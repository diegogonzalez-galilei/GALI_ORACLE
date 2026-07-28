"""
SQLite persistence layer for Galilei Codex.

Pinecone stores vectors; this DB stores everything relational:
clients, notebooks, sources (with normalized text), topic trees,
question batches (Galilei platform JSON) and chat logs.
"""
import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from backend.core.config import get_settings

_SCHEMA = """
CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notebooks (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL REFERENCES notebooks(id),
    client_id TEXT NOT NULL REFERENCES clients(id),
    source_type TEXT NOT NULL,          -- scraped_menu | uploaded_pdf | uploaded_doc | pasted_text | voice_note
    origin TEXT NOT NULL DEFAULT 'internal_team',
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'processing',  -- processing | ready | failed | archived
    raw_uri TEXT,
    normalized_text TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1,
    indexed_at TEXT,                    -- when chunks were upserted to Pinecone
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL REFERENCES notebooks(id),
    source_id TEXT REFERENCES sources(id),
    parent_id TEXT REFERENCES topics(id),
    title TEXT NOT NULL,
    weight INTEGER NOT NULL DEFAULT 0,
    ordinal INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_batches (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL REFERENCES notebooks(id),
    client_id TEXT NOT NULL REFERENCES clients(id),
    source_ids TEXT NOT NULL DEFAULT '[]',
    topic_titles TEXT NOT NULL DEFAULT '[]',
    config TEXT NOT NULL DEFAULT '{}',
    output TEXT NOT NULL,               -- Galilei platform JSON, unchanged
    status TEXT NOT NULL DEFAULT 'draft',  -- draft | reviewed | exported
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_logs (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    question TEXT NOT NULL,
    retrieved TEXT NOT NULL DEFAULT '[]',
    answer TEXT NOT NULL,
    citations TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sources_notebook ON sources(notebook_id);
CREATE INDEX IF NOT EXISTS idx_sources_client ON sources(client_id);
CREATE INDEX IF NOT EXISTS idx_topics_source ON topics(source_id);
CREATE INDEX IF NOT EXISTS idx_batches_notebook ON question_batches(notebook_id);
CREATE INDEX IF NOT EXISTS idx_chatlogs_client ON chat_logs(client_id);
"""


def _db_path() -> Path:
    settings = get_settings()
    path = Path(getattr(settings, "sqlite_path", "./data/codex.db"))
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex


@contextmanager
def get_conn():
    conn = sqlite3.connect(_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(_SCHEMA)
        # Additive migrations (SQLite has no ADD COLUMN IF NOT EXISTS)
        batch_cols = {r["name"] for r in conn.execute("PRAGMA table_info(question_batches)")}
        if "image_matches" not in batch_cols:
            conn.execute("ALTER TABLE question_batches ADD COLUMN image_matches TEXT NOT NULL DEFAULT '[]'")
        client_cols = {r["name"] for r in conn.execute("PRAGMA table_info(clients)")}
        if "guidelines" not in client_cols:
            # Permanent human guidance injected into every question-generation prompt
            conn.execute("ALTER TABLE clients ADD COLUMN guidelines TEXT NOT NULL DEFAULT ''")


def row_to_dict(row: sqlite3.Row, json_fields: tuple[str, ...] = ()) -> dict:
    d = dict(row)
    for f in json_fields:
        if f in d and isinstance(d[f], str):
            try:
                d[f] = json.loads(d[f])
            except (json.JSONDecodeError, TypeError):
                pass
    return d


# ----------------------------------------------------------------------
# Clients / notebooks
# ----------------------------------------------------------------------

def ensure_client_and_notebook(client_id: str, client_name: str | None = None) -> str:
    """Idempotently create the client and its default notebook. Returns notebook_id."""
    display = client_name or client_id.replace("_", " ").title()
    with get_conn() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO clients (id, name, created_at) VALUES (?, ?, ?)",
            (client_id, display, now_iso()),
        )
        row = conn.execute(
            "SELECT id FROM notebooks WHERE client_id = ? ORDER BY created_at LIMIT 1",
            (client_id,),
        ).fetchone()
        if row:
            return row["id"]
        nb_id = new_id()
        conn.execute(
            "INSERT INTO notebooks (id, client_id, name, created_at) VALUES (?, ?, ?, ?)",
            (nb_id, client_id, f"Codex {display}", now_iso()),
        )
        return nb_id


def list_clients() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT c.id, c.name, c.created_at,
                      (SELECT COUNT(*) FROM sources s WHERE s.client_id = c.id AND s.status != 'archived') AS source_count
               FROM clients c ORDER BY c.name"""
        ).fetchall()
        return [dict(r) for r in rows]
