"""
Topic tree generation: the "content map" view (NotebookLM style).

Reuses the proven zero-invention TOC discipline: only real titles from the
source text, no invented sections. Weights sum to 100 per source.
"""
import logging

from fastapi import APIRouter, HTTPException

from backend.core.config import get_settings
from backend.core.gemini import generate_json
from backend.db import repo

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/topics", tags=["Topics"])

TOC_SYSTEM_PROMPT = """Eres un analista de contenido experto en manuales operativos para personal de restaurantes, hoteles y retail.

Tu única tarea: leer el texto fuente y devolver su tabla de contenidos como JSON.

REGLAS ESTRICTAS:
1. CERO INVENCIÓN. Solo temas que existen realmente en el texto. No inventes títulos, no agregues secciones "lógicas" que no estén.
2. Si el texto no tiene títulos explícitos, agrupa el contenido real en temas descriptivos cortos basados en lo que efectivamente dice.
3. Máximo 3 niveles de profundidad Y máximo 40 nodos en total. El mapa es para navegar, no un inventario: NUNCA listes ítems individuales (platos, productos, SKUs) como subtemas — agrúpalos por sección o categoría. Un menú de 100 platos produce ~20 temas (sus categorías), no 100.
4. Cada tema de primer nivel lleva "weight": un entero que refleja su importancia relativa (extensión, criticidad operativa como seguridad o alérgenos, número de subtemas). Los weights de primer nivel deben sumar EXACTAMENTE 100.
5. Títulos en el idioma del texto fuente, máximo 8 palabras.

FORMATO DE SALIDA (solo el JSON, nada más):
{"topics": [{"title": "string", "weight": 25, "subtopics": [{"title": "string", "subtopics": []}]}]}"""

MAX_SOURCE_CHARS = 400_000


@router.post("/{client_id}/{source_id}/generate")
async def generate_topics(client_id: str, source_id: str):
    source = repo.get_source(source_id)
    if not source or source["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Fuente no encontrada")
    text = (source.get("normalized_text") or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail="La fuente no tiene texto para analizar.")

    settings = get_settings()
    result = None
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            result = await generate_json(
                model=settings.gemini_topics_model,
                system_instruction=TOC_SYSTEM_PROMPT,
                user_text=f"TEXTO FUENTE:\n\n{text[:MAX_SOURCE_CHARS]}",
                temperature=0.2,
                max_output_tokens=16384,
            )
            break
        except Exception as exc:
            last_exc = exc
            logger.warning(f"Topic generation attempt {attempt + 1} failed for {source_id}: {exc}")
    if result is None:
        logger.error(f"Topic generation failed for {source_id}: {last_exc}", exc_info=True)
        raise HTTPException(status_code=502, detail="Error al generar el mapa de temas.")

    topics = result.get("topics") if isinstance(result, dict) else result
    if not isinstance(topics, list) or not topics:
        raise HTTPException(status_code=502, detail="El modelo no devolvió temas válidos.")

    return repo.replace_topics_for_source(source["notebook_id"], source_id, topics)


@router.get("/{client_id}/{source_id}")
async def get_topics(client_id: str, source_id: str):
    source = repo.get_source(source_id)
    if not source or source["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Fuente no encontrada")
    return repo.get_topics_for_source(source_id)
