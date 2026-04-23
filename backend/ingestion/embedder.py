"""
Gemini Embedding 2 wrapper.

Supports embedding text and images (bytes) using the multimodal
`gemini-embedding-2-preview` model. Both modalities land in the same
vector space, enabling cross-modal semantic search.

Gemini Embedding 2 specs:
  - Output dimensions: 3072 (default), configurable to 128-3072
  - Max input: 8192 tokens
  - Image support: up to 6 images per request
  - Combined (text + image) embeddings are supported in a single call
"""
import base64
import logging
import time
from enum import Enum
from typing import Optional

import google.generativeai as genai

from backend.core.config import get_settings

logger = logging.getLogger(__name__)

EMBEDDING_DIM = 3072


class TaskType(str, Enum):
    RETRIEVAL_DOCUMENT = "RETRIEVAL_DOCUMENT"
    RETRIEVAL_QUERY = "RETRIEVAL_QUERY"
    SEMANTIC_SIMILARITY = "SEMANTIC_SIMILARITY"


class Embedder:
    def __init__(self):
        settings = get_settings()
        genai.configure(api_key=settings.gemini_api_key)
        self._model = settings.gemini_embedding_model

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def embed_text(self, text: str, task_type: TaskType = TaskType.RETRIEVAL_DOCUMENT) -> list[float]:
        """Generate an embedding for a text string."""
        return self._embed(content=text, task_type=task_type)

    def embed_image(self, image_bytes: bytes, task_type: TaskType = TaskType.RETRIEVAL_DOCUMENT) -> list[float]:
        """Generate an embedding for raw image bytes (JPEG/PNG/WEBP)."""
        image_part = self._make_image_part(image_bytes)
        return self._embed(content=image_part, task_type=task_type)

    def embed_text_and_image(
        self,
        text: str,
        image_bytes: bytes,
        task_type: TaskType = TaskType.RETRIEVAL_DOCUMENT,
    ) -> list[float]:
        """
        Generate a single aggregated embedding from text + image combined.
        Gemini Embedding 2 maps multi-modal inputs into a unified vector.
        """
        image_part = self._make_image_part(image_bytes)
        return self._embed(content=[text, image_part], task_type=task_type)

    def embed_query(self, query: str) -> list[float]:
        """Embed a user query (uses RETRIEVAL_QUERY task type for better recall)."""
        return self.embed_text(query, task_type=TaskType.RETRIEVAL_QUERY)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _make_image_part(self, image_bytes: bytes) -> dict:
        """Build an inline image part for the Gemini API."""
        return {
            "inline_data": {
                "mime_type": "image/jpeg",
                "data": base64.b64encode(image_bytes).decode("utf-8"),
            }
        }

    def _embed(self, content, task_type: TaskType, retries: int = 3) -> list[float]:
        """Call the Gemini embedding API with retry on transient errors."""
        for attempt in range(retries):
            try:
                response = genai.embed_content(
                    model=f"models/{self._model}",
                    content=content,
                    task_type=task_type.value,
                    output_dimensionality=EMBEDDING_DIM,
                )
                emb = response["embedding"]
                if emb and isinstance(emb[0], list):
                    n = len(emb)
                    return [sum(emb[i][j] for i in range(n)) / n for j in range(len(emb[0]))]
                return list(emb)
            except Exception as exc:
                if attempt < retries - 1:
                    wait = 2 ** attempt
                    logger.warning(f"Embedding attempt {attempt + 1} failed: {exc}. Retrying in {wait}s...")
                    time.sleep(wait)
                else:
                    logger.error(f"Embedding failed after {retries} attempts: {exc}")
                    raise
