"""
Chunk + embed + index manual sources into Pinecone.

Extends the dish-vector pattern to document chunks:
    id: {client_id}__src_{source_id}__chunk_{n}
    metadata: {source_id, source_title, chunk_index, page, text, type: "doc_chunk"}

Page anchors come from the "[PAGE n]" markers the extractor inserts,
so chat citations can point back to the exact page.
"""
import logging
import re
import time

from backend.db import repo
from backend.db.database import now_iso
from backend.ingestion.embedder import Embedder
from backend.ingestion.pinecone_client import PineconeClient

logger = logging.getLogger(__name__)

TARGET_CHARS = 2400   # ~600 tokens
MAX_CHARS = 3200      # ~800 tokens hard cap
OVERLAP_CHARS = 300
RATE_LIMIT_DELAY_SECONDS = 0.3

_PAGE_RE = re.compile(r"\[PAGE (\d+)\]")


def chunk_text(text: str) -> list[dict]:
    """Split into paragraph-aligned chunks with overlap and page anchors."""
    paragraphs = [p for p in re.split(r"\n\s*\n", text) if p.strip()]
    chunks: list[dict] = []
    current = ""
    current_page = 1

    def flush():
        nonlocal current
        if current.strip():
            chunks.append({"text": current.strip(), "page": current_page})
        current = ""

    for para in paragraphs:
        page_match = _PAGE_RE.search(para)
        if page_match:
            current_page = int(page_match.group(1))

        if len(current) + len(para) > TARGET_CHARS and current:
            flush()
            # overlap: carry the tail of the previous chunk
            prev_tail = chunks[-1]["text"][-OVERLAP_CHARS:] if chunks else ""
            current = prev_tail + "\n" if prev_tail else ""

        while len(para) > MAX_CHARS:
            current += para[:MAX_CHARS]
            flush()
            para = para[MAX_CHARS - OVERLAP_CHARS:]
        current += ("\n\n" if current else "") + para

    flush()
    return [c for c in chunks if len(c["text"]) > 50]


def index_source(source_id: str) -> int:
    """Chunk a ready source, embed each chunk and upsert into the client namespace."""
    source = repo.get_source(source_id)
    if not source:
        logger.warning(f"index_source: source {source_id} not found")
        return 0
    text = (source.get("normalized_text") or "").strip()
    if not text:
        logger.warning(f"index_source: source {source_id} has no text")
        return 0

    client_id = source["client_id"]
    chunks = chunk_text(text)
    if not chunks:
        logger.warning(f"index_source: no chunks produced for {source_id}")
        return 0

    embedder = Embedder()
    pinecone = PineconeClient()
    index = pinecone._index

    # Clear previous chunks of this source (re-index on version change)
    old_ids = [f"{client_id}__src_{source_id}__chunk_{i}" for i in range(500)]
    try:
        index.delete(ids=old_ids, namespace=client_id)
    except Exception:
        pass

    vectors = []
    for i, chunk in enumerate(chunks):
        try:
            vec = embedder.embed_text(chunk["text"])
        except Exception as exc:
            logger.error(f"Embedding chunk {i} of {source_id} failed: {exc}")
            continue
        vectors.append({
            "id": f"{client_id}__src_{source_id}__chunk_{i}",
            "values": vec,
            "metadata": {
                "type": "doc_chunk",
                "client_id": client_id,
                "source_id": source_id,
                "source_title": source["title"],
                "source_type": source["source_type"],
                "chunk_index": i,
                "page": chunk["page"],
                # Store the FULL chunk, not a truncated slice — a 2000-char cap here
                # silently dropped the tail of any chunk near MAX_CHARS (3200), even
                # when that chunk was correctly retrieved (real incident: a menu row
                # landed at char 2074 of its chunk and got cut off before the model
                # ever saw it). Pinecone's per-vector metadata limit is 40KB, so
                # MAX_CHARS here has huge headroom.
                "text": chunk["text"][:MAX_CHARS],
            },
        })
        time.sleep(RATE_LIMIT_DELAY_SECONDS)

    if vectors:
        for start in range(0, len(vectors), 50):
            index.upsert(vectors=vectors[start:start + 50], namespace=client_id)
        repo.update_source(source_id, indexed_at=now_iso())
        logger.info(f"Indexed {len(vectors)} chunks for source '{source['title']}' ({client_id})")
    return len(vectors)
