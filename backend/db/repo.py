"""Repository functions over the SQLite layer (sources, topics, batches, chat logs)."""
import json

from backend.db.database import get_conn, new_id, now_iso, row_to_dict


# ----------------------------------------------------------------------
# Sources
# ----------------------------------------------------------------------

def create_source(
    notebook_id: str,
    client_id: str,
    source_type: str,
    title: str,
    raw_uri: str | None = None,
    normalized_text: str | None = None,
    metadata: dict | None = None,
    origin: str = "internal_team",
    status: str = "processing",
) -> dict:
    sid = new_id()
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO sources
               (id, notebook_id, client_id, source_type, origin, title, status,
                raw_uri, normalized_text, metadata, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (sid, notebook_id, client_id, source_type, origin, title, status,
             raw_uri, normalized_text, json.dumps(metadata or {}), now_iso()),
        )
    return get_source(sid)


def update_source(source_id: str, **fields) -> None:
    if not fields:
        return
    if "metadata" in fields and isinstance(fields["metadata"], dict):
        fields["metadata"] = json.dumps(fields["metadata"])
    cols = ", ".join(f"{k} = ?" for k in fields)
    with get_conn() as conn:
        conn.execute(f"UPDATE sources SET {cols} WHERE id = ?", (*fields.values(), source_id))


def get_source(source_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        return row_to_dict(row, ("metadata",)) if row else None


def list_sources(client_id: str, include_text: bool = False) -> list[dict]:
    cols = "*" if include_text else (
        "id, notebook_id, client_id, source_type, origin, title, status, raw_uri, "
        "metadata, version, indexed_at, created_at, "
        "LENGTH(COALESCE(normalized_text, '')) AS text_length"
    )
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {cols} FROM sources WHERE client_id = ? AND status != 'archived' ORDER BY created_at DESC",
            (client_id,),
        ).fetchall()
        return [row_to_dict(r, ("metadata",)) for r in rows]


def archive_source(source_id: str) -> None:
    update_source(source_id, status="archived")


# ----------------------------------------------------------------------
# Topics
# ----------------------------------------------------------------------

def replace_topics_for_source(notebook_id: str, source_id: str, tree: list[dict]) -> list[dict]:
    """Replace the topic tree of a source. `tree` items: {title, weight, subtopics:[...]}"""
    with get_conn() as conn:
        conn.execute("DELETE FROM topics WHERE source_id = ?", (source_id,))

        def insert(nodes: list[dict], parent_id: str | None):
            for i, node in enumerate(nodes):
                tid = new_id()
                conn.execute(
                    """INSERT INTO topics (id, notebook_id, source_id, parent_id, title, weight, ordinal, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (tid, notebook_id, source_id, parent_id,
                     node.get("title", "Sin título"), int(node.get("weight", 0)), i, now_iso()),
                )
                children = node.get("subtopics") or node.get("subsections") or []
                if children:
                    insert(children, tid)

        insert(tree, None)
    return get_topics_for_source(source_id)


def get_topics_for_source(source_id: str) -> list[dict]:
    """Return the topic tree (nested) for a source."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM topics WHERE source_id = ? ORDER BY ordinal", (source_id,)
        ).fetchall()
    nodes = {r["id"]: {**dict(r), "subtopics": []} for r in rows}
    roots = []
    for n in nodes.values():
        if n["parent_id"] and n["parent_id"] in nodes:
            nodes[n["parent_id"]]["subtopics"].append(n)
        else:
            roots.append(n)
    return roots


# ----------------------------------------------------------------------
# Client guidelines
# ----------------------------------------------------------------------

def get_client_guidelines(client_id: str) -> str:
    with get_conn() as conn:
        row = conn.execute("SELECT guidelines FROM clients WHERE id = ?", (client_id,)).fetchone()
        return row["guidelines"] if row else ""


def set_client_guidelines(client_id: str, guidelines: str) -> str:
    with get_conn() as conn:
        conn.execute("UPDATE clients SET guidelines = ? WHERE id = ?", (guidelines, client_id))
    return get_client_guidelines(client_id)


# ----------------------------------------------------------------------
# Question batches
# ----------------------------------------------------------------------

def create_batch(
    notebook_id: str,
    client_id: str,
    source_ids: list[str],
    topic_titles: list[str],
    config: dict,
    output: str,
    image_matches: str = "[]",
) -> dict:
    bid = new_id()
    ts = now_iso()
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO question_batches
               (id, notebook_id, client_id, source_ids, topic_titles, config, output, image_matches, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)""",
            (bid, notebook_id, client_id, json.dumps(source_ids), json.dumps(topic_titles),
             json.dumps(config), output, image_matches, ts, ts),
        )
    return get_batch(bid)


_BATCH_JSON_FIELDS = ("source_ids", "topic_titles", "config", "image_matches")


def get_batch(batch_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM question_batches WHERE id = ?", (batch_id,)).fetchone()
        return row_to_dict(row, _BATCH_JSON_FIELDS) if row else None


def list_batches(client_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM question_batches WHERE client_id = ? ORDER BY created_at DESC",
            (client_id,),
        ).fetchall()
        return [row_to_dict(r, _BATCH_JSON_FIELDS) for r in rows]


def update_batch_image_matches(batch_id: str, image_matches: str) -> dict | None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE question_batches SET image_matches = ?, updated_at = ? WHERE id = ?",
            (image_matches, now_iso(), batch_id),
        )
    return get_batch(batch_id)


def update_batch(
    batch_id: str,
    output: str | None = None,
    status: str | None = None,
    image_matches: str | None = None,
    config: str | None = None,
) -> dict | None:
    fields: dict = {"updated_at": now_iso()}
    if output is not None:
        fields["output"] = output
    if status is not None:
        fields["status"] = status
    if image_matches is not None:
        fields["image_matches"] = image_matches
    if config is not None:
        fields["config"] = config
    cols = ", ".join(f"{k} = ?" for k in fields)
    with get_conn() as conn:
        conn.execute(f"UPDATE question_batches SET {cols} WHERE id = ?", (*fields.values(), batch_id))
    return get_batch(batch_id)


def delete_batch(batch_id: str) -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM question_batches WHERE id = ?", (batch_id,))


# ----------------------------------------------------------------------
# Chat logs
# ----------------------------------------------------------------------

def log_chat(client_id: str, question: str, retrieved: list, answer: str, citations: list) -> None:
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO chat_logs (id, client_id, question, retrieved, answer, citations, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (new_id(), client_id, question, json.dumps(retrieved, ensure_ascii=False),
             answer, json.dumps(citations, ensure_ascii=False), now_iso()),
        )
