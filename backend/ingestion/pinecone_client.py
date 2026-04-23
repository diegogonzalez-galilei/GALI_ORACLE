"""
Pinecone vector store client.

Uses namespaces to isolate data per client:
    Index: galilei-menu
    ├── namespace: cliente_a
    ├── namespace: cliente_b
    └── namespace: cliente_c

Each dish produces 2-3 vectors:
    {client_id}__{dish_slug}__text    → text embedding
    {client_id}__{dish_slug}__image   → image embedding
    {client_id}__{dish_slug}__combined → text+image embedding (optional)
"""
import logging
from typing import Optional

from pinecone import Pinecone, ServerlessSpec

from backend.core.config import get_settings
from backend.ingestion.embedder import EMBEDDING_DIM

logger = logging.getLogger(__name__)


def _make_vector_id(client_id: str, dish_slug: str, vector_type: str) -> str:
    return f"{client_id}__{dish_slug}__{vector_type}"


class PineconeClient:
    def __init__(self):
        settings = get_settings()
        self._pc = Pinecone(api_key=settings.pinecone_api_key)
        self._index_name = settings.pinecone_index_name
        self._index = self._get_or_create_index()

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def upsert_dish(
        self,
        client_id: str,
        dish_slug: str,
        metadata: dict,
        text_vector: Optional[list[float]] = None,
        image_vector: Optional[list[float]] = None,
        combined_vector: Optional[list[float]] = None,
    ) -> None:
        """Upsert all available vectors for a dish into the client namespace."""
        vectors = []

        if text_vector:
            vectors.append({
                "id": _make_vector_id(client_id, dish_slug, "text"),
                "values": text_vector,
                "metadata": {**metadata, "type": "text"},
            })

        if image_vector:
            vectors.append({
                "id": _make_vector_id(client_id, dish_slug, "image"),
                "values": image_vector,
                "metadata": {**metadata, "type": "image"},
            })

        if combined_vector:
            vectors.append({
                "id": _make_vector_id(client_id, dish_slug, "combined"),
                "values": combined_vector,
                "metadata": {**metadata, "type": "combined"},
            })

        if not vectors:
            logger.warning(f"No vectors to upsert for dish '{dish_slug}' (client '{client_id}')")
            return

        self._index.upsert(vectors=vectors, namespace=client_id)
        logger.debug(f"Upserted {len(vectors)} vector(s) for '{dish_slug}' in namespace '{client_id}'")

    def query(
        self,
        client_id: str,
        query_vector: list[float],
        top_k: int = 5,
        filter: Optional[dict] = None,
    ) -> list[dict]:
        """
        Semantic search within a client namespace.
        Returns matches with metadata, deduplicated to one entry per dish.
        """
        response = self._index.query(
            namespace=client_id,
            vector=query_vector,
            top_k=top_k * 2,  # fetch extra to account for dedup
            include_metadata=True,
            filter=filter,
        )
        return self._deduplicate_by_dish(response["matches"], top_k)

    def get_existing_metadata(self, client_id: str, dish_slug: str) -> Optional[dict]:
        """
        Fetch stored metadata for a dish to check last_modified for incremental sync.
        Returns None if the dish doesn't exist in the index yet.
        """
        vector_id = _make_vector_id(client_id, dish_slug, "text")
        try:
            result = self._index.fetch(ids=[vector_id], namespace=client_id)
            vectors = result.get("vectors", {})
            if vector_id in vectors:
                return vectors[vector_id].get("metadata", {})
        except Exception as exc:
            logger.warning(f"Could not fetch metadata for '{vector_id}': {exc}")
        return None

    def delete_dish(self, client_id: str, dish_slug: str) -> None:
        """Remove all vectors for a dish from the client namespace."""
        ids = [
            _make_vector_id(client_id, dish_slug, t)
            for t in ("text", "image", "combined")
        ]
        self._index.delete(ids=ids, namespace=client_id)
        logger.info(f"Deleted vectors for dish '{dish_slug}' in namespace '{client_id}'")

    def delete_namespace(self, client_id: str) -> None:
        """Remove all vectors in a client namespace (full re-index)."""
        self._index.delete(delete_all=True, namespace=client_id)
        logger.info(f"Cleared namespace '{client_id}'")

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _get_or_create_index(self):
        """Return existing index or create it with correct dimensions."""
        existing = [idx.name for idx in self._pc.list_indexes()]
        if self._index_name not in existing:
            logger.info(f"Creating Pinecone index '{self._index_name}' (dim={EMBEDDING_DIM})")
            self._pc.create_index(
                name=self._index_name,
                dimension=EMBEDDING_DIM,
                metric="cosine",
                spec=ServerlessSpec(cloud="aws", region="us-east-1"),
            )
        return self._pc.Index(self._index_name)

    def _deduplicate_by_dish(self, matches: list[dict], top_k: int) -> list[dict]:
        """
        When multiple vector types (text, image, combined) match for the same dish,
        keep only the highest-scoring one per dish.
        """
        seen: dict[str, dict] = {}
        for match in matches:
            meta = match.get("metadata", {})
            dish_slug = meta.get("dish_slug", match["id"])
            if dish_slug not in seen or match["score"] > seen[dish_slug]["score"]:
                seen[dish_slug] = match
        sorted_matches = sorted(seen.values(), key=lambda m: m["score"], reverse=True)
        return sorted_matches[:top_k]
