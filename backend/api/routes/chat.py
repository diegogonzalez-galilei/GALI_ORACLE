"""
Conversational RAG endpoint with verifiable citations.

Flow per request:
    1. Embed the user's query with Gemini (RETRIEVAL_QUERY task type)
    2. Search Pinecone in the client's namespace — dishes AND doc chunks
    3. Number every retrieved passage as [S1]..[Sn]
    4. Ask Gemini for a structured JSON answer citing only those markers
    5. Return answer + citations (exact passages) + dishes (for UI cards)
    6. Log question/retrieved/answer/citations for grounding review
"""
import json
import logging

import httpx

from fastapi import APIRouter, HTTPException

from backend.api.models import ChatRequest, ChatResponse, Citation, DishResult
from backend.core.config import get_settings
from backend.core.gemini import parse_json_loose
from backend.db import repo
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


MIN_SCORE = 0.45
TOP_K = 10

# Safety-critical themes get a stricter bar: better an explicit "no está en
# las fuentes" than a confident guess about allergens or food safety.
SAFETY_KEYWORDS = ("alerg", "allerg", "gluten", "mani", "maní", "intoler", "celiac", "contamin")


def _build_passages(matches: list[dict]) -> list[dict]:
    """Convert Pinecone matches into numbered source passages for the prompt."""
    passages = []
    for match in matches:
        if match.get("score", 0.0) < MIN_SCORE:
            continue
        meta = match.get("metadata", {})
        if meta.get("type") == "doc_chunk":
            passages.append({
                "kind": "doc",
                "source_id": meta.get("source_id", ""),
                "source_title": meta.get("source_title", "Documento"),
                "passage": meta.get("text", ""),
                "page": int(meta["page"]) if meta.get("page") else None,
                "score": match.get("score", 0.0),
            })
        elif meta.get("dish_name"):
            desc = meta.get("description", "")
            passages.append({
                "kind": "dish",
                "source_id": meta.get("dish_slug", ""),
                "source_title": meta.get("dish_name", "Plato"),
                "passage": desc or meta.get("dish_name", ""),
                "category": meta.get("category", ""),
                "subcategory": meta.get("subcategory", ""),
                "img_file_id": meta.get("img_file_id", ""),
                "price": meta.get("price", ""),
                "score": match.get("score", 0.0),
            })
    return passages


def _build_system_prompt(client_name: str, passages: list[dict], strict: bool) -> str:
    if passages:
        blocks = []
        for i, p in enumerate(passages, 1):
            header = f"[S{i}] {p['source_title']}"
            if p.get("page"):
                header += f" (página {p['page']})"
            if p.get("price"):
                header += f" — Precio: {p['price']}"
            blocks.append(f"{header}\n{p['passage']}")
        context = "EXTRACTOS DE FUENTE DISPONIBLES:\n\n" + "\n\n---\n\n".join(blocks)
    else:
        context = "EXTRACTOS DE FUENTE DISPONIBLES:\n\n(ninguno relevante)"

    strict_note = ""
    if strict:
        strict_note = (
            "\nATENCIÓN: la consulta toca un tema crítico de seguridad (alérgenos o similar). "
            "Sé todavía más estricto: si el dato exacto no está literal en los extractos, responde que no está y recomienda confirmar con el gerente. Nunca lo deduzcas."
        )

    return f"""Eres GaliOráculo, el asistente interno de Galilei para el equipo de {client_name}.
Ayudas a empleados y colaboradores con el menú y los manuales operativos: ingredientes, preparaciones, protocolos, estándares y alérgenos.

Tu tono es de compañero de trabajo: cercano, claro, directo, en español, sin corporativismo.

REGLAS DE GROUNDING (inquebrantables):
1. Responde ÚNICAMENTE con información que esté en los extractos de fuente de abajo. Cero conocimiento externo, cero deducciones más allá del texto.
2. Cada afirmación factual debe terminar con su marcador de cita: [S1], [S2], etc. Solo puedes citar marcadores que existan abajo.
3. Si la respuesta no está en los extractos, dilo claro: explica que ese dato aún no está en el Codex y sugiere confirmar con el gerente. En ese caso "citations" va vacío.
4. Respuestas cortas y útiles: 1 a 4 frases. Sin relleno.
5. Nunca menciones imágenes ni si un plato tiene foto (la interfaz las muestra sola).{strict_note}

FORMATO DE SALIDA — SOLO este JSON, nada más:
{{"answer": "texto con marcadores [S1] inline", "citations": [{{"marker": "S1"}}], "grounded": true}}
- "citations": lista de los marcadores que realmente usaste en la respuesta.
- "grounded": false solo cuando no pudiste responder desde las fuentes.

{context}"""


def _extract_dishes(passages: list[dict], cited_markers: set[str]) -> list[DishResult]:
    """Dish cards for the UI: cited dishes first, else top-scoring dishes."""
    dishes = []
    for i, p in enumerate(passages, 1):
        if p["kind"] != "dish":
            continue
        if cited_markers and f"S{i}" not in cited_markers:
            continue
        dishes.append(
            DishResult(
                dish_name=p["source_title"],
                category=p.get("category", ""),
                subcategory=p.get("subcategory", ""),
                img_file_id=p.get("img_file_id", ""),
                description=p["passage"],
                price=p.get("price", ""),
                score=round(p["score"], 4),
            )
        )
    return dishes[:6]


@router.post("/{client_id}", response_model=ChatResponse)
async def chat(client_id: str, body: ChatRequest):
    """Grounded RAG endpoint for a client's menu + manuals, with citations."""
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

    # 2. Retrieve dishes + doc chunks from the client namespace
    try:
        matches = _get_pinecone().query(
            client_id=client_id,
            query_vector=query_vector,
            top_k=TOP_K,
        )
    except Exception as exc:
        logger.error(f"Pinecone query failed: {exc}")
        raise HTTPException(status_code=502, detail="Error al buscar en las fuentes.")

    passages = _build_passages(matches)
    strict = any(k in body.message.lower() for k in SAFETY_KEYWORDS)
    system_prompt = _build_system_prompt(
        client_name=client_id.replace("_", " ").title(),
        passages=passages,
        strict=strict,
    )

    # 3. Conversation history + current message
    contents = []
    for msg in body.history:
        role = "user" if msg.role == "user" else "model"
        contents.append({"role": role, "parts": [{"text": msg.content}]})
    contents.append({"role": "user", "parts": [{"text": body.message}]})

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 1536,
            "responseMimeType": "application/json",
        },
    }

    # 4. Gemini call (REST; key via header so it never lands in logs).
    # Retries on transient network errors / truncated JSON — the same class of
    # intermittent failure the question generator hit, now hardened here too.
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_chat_model}:generateContent"
    parsed = None
    last_exc: Exception | None = None
    for attempt in range(1, 4):
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                resp = await client.post(url, headers={"x-goog-api-key": settings.gemini_api_key}, json=payload)
            resp.raise_for_status()
            raw = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
            parsed = parse_json_loose(raw)
            break
        except Exception as exc:
            last_exc = exc
            logger.warning(f"Gemini chat attempt {attempt} failed: {type(exc).__name__}: {exc}")
    if parsed is None:
        logger.error(f"Gemini chat failed after retries: {last_exc}", exc_info=True)
        raise HTTPException(status_code=502, detail="Error al generar respuesta.")

    answer = parsed.get("answer", "") if isinstance(parsed, dict) else str(parsed)
    raw_citations = parsed.get("citations", []) if isinstance(parsed, dict) else []
    cited_markers = {
        c.get("marker", "").strip() for c in raw_citations if isinstance(c, dict) and c.get("marker")
    }

    # 5. Resolve markers back to the exact retrieved passages
    citations: list[Citation] = []
    for i, p in enumerate(passages, 1):
        marker = f"S{i}"
        if marker in cited_markers:
            citations.append(
                Citation(
                    marker=marker,
                    source_id=p["source_id"],
                    source_title=p["source_title"],
                    passage=p["passage"][:1200],
                    page=p.get("page"),
                    kind=p["kind"],
                )
            )

    dishes = _extract_dishes(passages, cited_markers)

    # 6. Grounding log
    try:
        repo.log_chat(
            client_id=client_id,
            question=body.message,
            retrieved=[{"marker": f"S{i}", "title": p["source_title"], "score": round(p["score"], 4)}
                       for i, p in enumerate(passages, 1)],
            answer=answer,
            citations=[c.model_dump() for c in citations],
        )
    except Exception as exc:
        logger.warning(f"Chat log failed: {exc}")

    return ChatResponse(reply=answer, dishes=dishes, citations=citations)
