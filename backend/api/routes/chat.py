"""
Conversational RAG endpoint.

Flow per request:
    1. Embed the user's query with Gemini (RETRIEVAL_QUERY task type)
    2. Search Pinecone in the client's namespace (top-k dishes)
    3. Build a context string from retrieved dish metadata + text
    4. Send context + conversation history + query to Gemini Chat
    5. Return the LLM reply + referenced dishes (for UI cards)
"""
import logging

import httpx

from fastapi import APIRouter, HTTPException

from backend.api.models import ChatRequest, ChatResponse, DishResult
from backend.core.config import get_settings
from backend.ingestion.embedder import Embedder
from backend.ingestion.pinecone_client import PineconeClient

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["Chat"])

_embedder: Embedder | None = None
_pinecone: PineconeClient | None = None


def _get_embedder() -> Embedder:
    global _embedder
    if _embedder is None:
        _embedder = Embedder()
    return _embedder


def _get_pinecone() -> PineconeClient:
    global _pinecone
    if _pinecone is None:
        _pinecone = PineconeClient()
    return _pinecone


def _build_context(matches: list[dict]) -> str:
    """Convert Pinecone matches into a readable context block for the LLM."""
    if not matches:
        return "No se encontraron platos relevantes en el menú."

    lines = ["Información del menú relevante para responder la consulta:\n"]
    for i, match in enumerate(matches, 1):
        meta = match.get("metadata", {})
        lines.append(
            f"{i}. **{meta.get('dish_name', 'Plato')}**"
            f" (Categoría: {meta.get('category', '—')}"
            f"{', ' + meta.get('subcategory') if meta.get('subcategory') else ''})"
        )
        if meta.get("description"):
            lines.append(f"   Descripción: {meta['description']}")
    return "\n".join(lines)


def _build_system_prompt(client_name: str, context: str) -> str:
    return f"""Eres GaliOráculo, el asistente interno de Galilei para el equipo de {client_name}.
Tu rol es ayudar a los empleados y colaboradores a conocer a fondo el menú: ingredientes, preparaciones, estándares de presentación, alérgenos y cualquier duda operativa sobre los platos.

Tu tono es directo, claro y de compañero de trabajo — no eres un asistente para clientes finales.
Responde SIEMPRE en español. Sé preciso y útil, sin rodeos innecesarios.
Si la información no está disponible, dilo claramente y sugiere a quién preguntar.

IMPORTANTE: Nunca menciones imágenes ni digas si un plato tiene o no tiene foto. Las imágenes se muestran automáticamente en la interfaz — ese no es tu trabajo.

{context}"""


MIN_SCORE = 0.65

def _extract_dishes(matches: list[dict]) -> list[DishResult]:
    dishes = []
    for match in matches:
        if match.get("score", 0.0) < MIN_SCORE:
            continue
        meta = match.get("metadata", {})
        if not meta.get("dish_name"):
            continue
        dishes.append(
            DishResult(
                dish_name=meta.get("dish_name", ""),
                category=meta.get("category", ""),
                subcategory=meta.get("subcategory", ""),
                img_file_id=meta.get("img_file_id", ""),
                description=meta.get("description", ""),
                score=round(match.get("score", 0.0), 4),
            )
        )
    return dishes


@router.post("/{client_id}", response_model=ChatResponse)
async def chat(client_id: str, body: ChatRequest):
    """RAG conversational endpoint for a specific client's menu."""
    settings = get_settings()

    # 1. Embed the query — enrich with recent history for context-dependent queries
    recent_context = " ".join(
        m.content[:120] for m in body.history[-3:] if m.role == "user"
    )
    search_query = f"{recent_context} {body.message}".strip() if recent_context else body.message

    try:
        query_vector = _get_embedder().embed_query(search_query)
    except Exception as exc:
        logger.error(f"Embedding failed: {exc}")
        raise HTTPException(status_code=502, detail="Error al procesar tu consulta.")

    # 2. Retrieve relevant dishes from Pinecone
    try:
        matches = _get_pinecone().query(
            client_id=client_id,
            query_vector=query_vector,
            top_k=8,
        )
    except Exception as exc:
        logger.error(f"Pinecone query failed: {exc}")
        raise HTTPException(status_code=502, detail="Error al buscar en el menú.")

    # 3. Build context and system prompt
    context = _build_context(matches)
    system_prompt = _build_system_prompt(
        client_name=client_id.replace("_", " ").title(),
        context=context,
    )

    # 4. Build conversation history + current message
    contents = []
    for msg in body.history:
        role = "user" if msg.role == "user" else "model"
        contents.append({"role": role, "parts": [{"text": msg.content}]})
    contents.append({"role": "user", "parts": [{"text": body.message}]})

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.7, "maxOutputTokens": 1024},
    }

    # 5. Call Gemini REST API directly (avoids gRPC routing issues)
    try:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_chat_model}:generateContent"
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(url, params={"key": settings.gemini_api_key}, json=payload)
        resp.raise_for_status()
        reply_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
    except Exception as exc:
        logger.error(f"Gemini chat failed: {exc}")
        raise HTTPException(status_code=502, detail="Error al generar respuesta.")

    return ChatResponse(
        reply=reply_text,
        dishes=_extract_dishes(matches),
    )
