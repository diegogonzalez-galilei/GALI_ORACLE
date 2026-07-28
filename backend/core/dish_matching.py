"""
Auto-match a product/dish photo to each generated question.

Embeds the question text and searches the client's Pinecone namespace
(which already holds per-dish vectors carrying img_file_id). This is a
PREVIEW enrichment stored NEXT TO the platform-contract `output` — never
inside it — so the frozen question JSON stays byte-identical.
"""
import asyncio
import logging

from backend.ingestion.embedder import Embedder
from backend.ingestion.pinecone_client import PineconeClient

logger = logging.getLogger(__name__)

# Stricter than chat's 0.45: here we pick ONE illustrative photo per question,
# not broad grounding context — a weak match is worse than no image.
MIN_DISH_MATCH_SCORE = 0.55
CONCURRENCY = 5


def _question_text(q: dict) -> str:
    t = q.get("text", {})
    parts = [t.get("es") or t.get("en") or ""]
    # Include the correct answer — it usually names the dish the question is about.
    for opt in q.get("options", []):
        if opt.get("isValid"):
            ot = opt.get("text", {})
            parts.append(ot.get("es") or ot.get("en") or "")
    return " ".join(p for p in parts if p)


async def match_questions_to_dishes(client_id: str, questions: list[dict]) -> list[dict]:
    """Return [{question_id, img_file_id, dish_name, dish_slug, match_score}] for
    each question with a confident dish match. Questions without one are omitted."""
    if not questions:
        return []

    embedder = Embedder()
    pinecone = PineconeClient()
    semaphore = asyncio.Semaphore(CONCURRENCY)

    # question_id is the 1-BASED POSITION in the output array, not the LLM's own
    # "id" field — older batches lack per-question ids, and position is the one
    # join key that is always stable for a frozen output string.
    async def match_one(position: int, q: dict) -> dict | None:
        text = _question_text(q)
        if not text.strip():
            return None
        async with semaphore:
            try:
                vector = await asyncio.to_thread(embedder.embed_query, text)
                matches = await asyncio.to_thread(
                    pinecone.query, client_id, vector, 3
                )
            except Exception as exc:
                logger.warning(f"Dish match failed for question #{position}: {exc}")
                return None
        for m in matches:
            meta = m.get("metadata", {})
            if meta.get("dish_name") and meta.get("img_file_id") and m.get("score", 0) >= MIN_DISH_MATCH_SCORE:
                return {
                    "question_id": position,
                    "img_file_id": meta["img_file_id"],
                    "dish_name": meta["dish_name"],
                    "dish_slug": meta.get("dish_slug", ""),
                    "match_score": round(m["score"], 4),
                }
        return None

    results = await asyncio.gather(*(match_one(i, q) for i, q in enumerate(questions, 1)))
    return [r for r in results if r]
