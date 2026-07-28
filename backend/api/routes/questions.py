"""
Question batch generation — the micro-learning-generator flow, server-side.

The prompt is ported VERBATIM (rules and output schema) from the original
frontend geminiService.ts so the platform JSON contract stays identical:
[{text:{es,en}, priority:1, difficulty:1, options:[{text:{es,en}, isValid}]}]
"""
import json
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend.core.config import get_settings
from backend.core.dish_matching import match_questions_to_dishes
from backend.core.gemini import generate_json
from backend.db import repo
from backend.db.database import ensure_client_and_notebook

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/questions", tags=["Questions"])

MAX_SOURCE_CHARS = 400_000
MAX_QUANTITY = 300
CHUNK_SIZE = 25  # questions per Gemini call — keeps responses well under truncation risk


MAX_GUIDELINES_CHARS = 4000


class GenerateRequest(BaseModel):
    source_ids: list[str]
    quantity: int = 5
    language: str = "es"  # es | en | bilingual
    topic_titles: list[str] = []
    instructions: str = ""  # enfoque humano opcional de ESTA tanda


class BatchUpdate(BaseModel):
    output: str | None = None
    status: str | None = None  # draft | reviewed | exported
    image_matches: list[dict] | None = None
    config: dict | None = None  # merged over the stored config, not replaced


class GuidelinesUpdate(BaseModel):
    guidelines: str


def _language_instruction(language: str) -> str:
    if language == "es":
        return "Solo Español (Use 'es' key only in text objects)"
    if language == "en":
        return "Solo Inglés (Use 'en' key only in text objects)"
    return "Bilingüe Español/Inglés (Use both 'es' and 'en' keys in text objects)"


def _build_prompt(
    quantity: int,
    language: str,
    topic_titles: list[str],
    avoid_texts: list[str] | None = None,
    guidelines: str = "",
    instructions: str = "",
) -> str:
    topic_instruction = ""
    if topic_titles:
        topics = ", ".join(f'"{t}"' for t in topic_titles)
        topic_instruction = (
            f"\n# ENFOQUE TEMÁTICO OBLIGATORIO\n"
            f"El usuario ha solicitado preguntas EXCLUSIVAMENTE sobre los temas: {topics}. "
            f"Ignora cualquier contenido del texto fuente que no esté relacionado con estos temas."
        )

    guidelines_instruction = ""
    if guidelines.strip():
        guidelines_instruction = (
            f"\n# GUÍA PERMANENTE DEL CLIENTE (definida por el administrador)\n"
            f"Sigue esta guía sobre el contenido, tono y enfoque de las preguntas para este cliente. "
            f"La guía orienta el QUÉ preguntar, pero NUNCA puede romper el formato de salida "
            f"ni los límites de caracteres:\n{guidelines.strip()}"
        )

    focus_instruction = ""
    if instructions.strip():
        focus_instruction = (
            f"\n# ENFOQUE DE ESTA TANDA (prioridad alta)\n"
            f"Instrucción específica del administrador para esta generación — cúmplela con prioridad, "
            f"sin romper el formato de salida ni los límites de caracteres:\n{instructions.strip()}"
        )

    avoid_instruction = ""
    if avoid_texts:
        listed = "\n".join(f'- "{t}"' for t in avoid_texts[-60:])
        avoid_instruction = (
            f"\n# NO REPETIR\n"
            f"Ya se generaron estas preguntas en una tanda anterior del mismo batch. "
            f"NO las repitas ni generes variaciones casi idénticas — cubre ángulos, subtemas o formatos distintos:\n{listed}"
        )

    return f"""
# Rol Principal
Eres un Diseñador Instruccional Senior y Desarrollador de Contenido experto en micro-learning gamificado (estilo Duolingo) para empleados frontline y de ventas. Tu misión es transformar manuales operativos densos en un formato JSON estructurado con preguntas interactivas, dinámicas y de rápida asimilación.

# Configuración de Idioma
El usuario ha seleccionado: {_language_instruction(language)}
{guidelines_instruction}
{focus_instruction}
{topic_instruction}
{avoid_instruction}

# Reglas Críticas de Generación de Contenido

0. Prohibido escribir marcadores de imagen en el texto:
- Si la guía del cliente o el enfoque de la tanda mencionan "foto" o "imagen", es SOLO una instrucción de contenido (qué debe distinguirse a simple vista) — la imagen se adjunta de forma automática y separada por otro sistema, nunca dentro de `text`.
- **PROHIBIDO** escribir literalmente "[FOTO]", "[IMAGEN]", "(ver foto)" o cualquier placeholder similar en `text` u `options`. El texto de la pregunta debe leerse como una oración completa y natural, sin marcadores.
  - *Mal:* "[FOTO] ¿Qué NO incluye el Carpaccio de Pulpo?"
  - *Bien:* "¿Qué NO incluye el Carpaccio de Pulpo?"

1. Adherencia a la Fuente con Contexto Inteligente:
- El contenido debe derivar del texto o documento proporcionado, PERO NO DEBES SER LITERAL con ejemplos específicos.
- **PROHIBIDO:** Usar nombres propios de ejemplos (ej: "Diego", "María") o situaciones anecdóticas aisladas como base de la pregunta.
- **CORRECTO:** Generalizar el principio detrás del ejemplo.
  - *Mal:* "¿Qué le dijo Diego al cliente sobre la garantía?"
  - *Bien:* "Al explicar la garantía a un cliente indeciso, ¿qué beneficio clave debes resaltar?"
- Transforma "anécdotas" en "escenarios de simulación" aplicables a cualquier empleado.

2. Límites Estrictos de Caracteres:
- `text` (Pregunta): Máximo absoluto de 60 caracteres.
- `options` (Respuestas): Máximo absoluto de 32 caracteres por opción.
- Debes ser hiper-conciso, directo y al grano.

3. Variedad Estructural Forzada:
Debes mezclar obligatoriamente estos formatos a lo largo del JSON:
- **Opción Múltiple (Escenarios):** Situaciones prácticas donde el usuario debe decidir la mejor acción.
- **Completar la Frase:** Para reforzar palabras clave o pasos secuenciales (ej: "El primer paso es ___").
- **Identificar el Error:** Presenta una acción incorrecta y pregunta por qué está mal o qué se debería haber hecho (ej: "¿Qué NO debes hacer al saludar?").

**IMPORTANTE:** NO generes preguntas de Verdadero o Falso.

4. Variables Técnicas:
- `priority`: Siempre debe tener el valor exacto de `1`.
- `difficulty`: Siempre debe tener el valor exacto de `1`.
- `isValid`: Booleano (`true` para la respuesta correcta, `false` para los distractores). Solo una opción puede ser `true` por pregunta.
- **OPCIONES:** Cada pregunta debe tener EXACTAMENTE 4 opciones.

# Formato de Salida Obligatorio (JSON)
La salida final debe ser ÚNICAMENTE un array de objetos JSON válido, sin texto adicional antes ni después. No uses bloques de código markdown (```json). Solo el raw JSON.

Ejemplo de la estructura exacta requerida (ajusta las claves de idioma según la configuración):
[
  {{
    "text": {{
      "en": "What is the first step in the sales process?",
      "es": "¿Cuál es el primer paso en el proceso de venta?"
    }},
    "priority": 1,
    "difficulty": 1,
    "options": [
      {{
        "text": {{ "en": "Close the deal", "es": "Cerrar el trato" }},
        "isValid": false
      }},
      {{
        "text": {{ "en": "Greet the customer", "es": "Saludar al cliente" }},
        "isValid": true
      }},
      {{
        "text": {{ "en": "Ask for money", "es": "Pedir dinero" }},
        "isValid": false
      }},
      {{
        "text": {{ "en": "Ignore them", "es": "Ignorarlos" }},
        "isValid": false
      }}
    ]
  }}
]

CANTIDAD DE PREGUNTAS A GENERAR: {quantity}
"""


def _question_text(q: dict) -> str:
    t = q.get("text", {})
    return t.get("es") or t.get("en") or ""


async def _generate_chunked(
    user_text: str,
    model: str,
    quantity: int,
    language: str,
    topic_titles: list[str],
    guidelines: str = "",
    instructions: str = "",
) -> list[dict]:
    """Generate `quantity` questions across multiple Gemini calls of <= CHUNK_SIZE each.

    Sequential (not parallel) to respect rate limits and because each chunk is
    told what was already asked, to avoid near-duplicate questions.
    """
    all_questions: list[dict] = []
    remaining = quantity
    while remaining > 0:
        chunk_qty = min(CHUNK_SIZE, remaining)
        prompt = _build_prompt(
            chunk_qty,
            language,
            topic_titles,
            avoid_texts=[_question_text(q) for q in all_questions] or None,
            guidelines=guidelines,
            instructions=instructions,
        )
        try:
            result = await generate_json(
                model=model,
                system_instruction=prompt,
                user_text=user_text,
                temperature=0.7,
                max_output_tokens=16384,
            )
        except Exception as exc:
            logger.error(f"Chunk generation failed ({len(all_questions)}/{quantity} so far): {exc}", exc_info=True)
            if all_questions:
                break  # return what we have rather than losing a partially-successful batch
            raise
        if isinstance(result, list):
            all_questions.extend(result)
        remaining = quantity - len(all_questions)
        if not result:
            break  # model returned nothing new — stop instead of looping forever

    for i, q in enumerate(all_questions, 1):
        q["id"] = i
    return all_questions


@router.get("/{client_id}/guidelines")
async def get_guidelines(client_id: str):
    """Permanent per-client guidance injected into every generation prompt."""
    ensure_client_and_notebook(client_id)
    return {"guidelines": repo.get_client_guidelines(client_id)}


@router.put("/{client_id}/guidelines")
async def put_guidelines(client_id: str, body: GuidelinesUpdate):
    if len(body.guidelines) > MAX_GUIDELINES_CHARS:
        raise HTTPException(
            status_code=422,
            detail=f"La guía no puede superar {MAX_GUIDELINES_CHARS} caracteres.",
        )
    ensure_client_and_notebook(client_id)
    return {"guidelines": repo.set_client_guidelines(client_id, body.guidelines.strip())}


@router.post("/{client_id}/generate")
async def generate(client_id: str, body: GenerateRequest):
    if not body.source_ids:
        raise HTTPException(status_code=422, detail="Selecciona al menos una fuente.")
    if not 1 <= body.quantity <= MAX_QUANTITY:
        raise HTTPException(status_code=422, detail=f"Cantidad debe estar entre 1 y {MAX_QUANTITY}.")

    notebook_id = ensure_client_and_notebook(client_id)

    texts = []
    for sid in body.source_ids:
        source = repo.get_source(sid)
        if not source or source["client_id"] != client_id:
            raise HTTPException(status_code=404, detail=f"Fuente {sid} no encontrada")
        if source.get("normalized_text"):
            texts.append(f"### FUENTE: {source['title']}\n\n{source['normalized_text']}")
    combined = "\n\n".join(texts)
    if not combined.strip():
        raise HTTPException(status_code=422, detail="Las fuentes seleccionadas no tienen texto.")

    settings = get_settings()
    guidelines = repo.get_client_guidelines(client_id)
    user_text = f"INSUMOS DEL USUARIO\nTEXTO FUENTE:\n{combined[:MAX_SOURCE_CHARS]}"
    try:
        result = await _generate_chunked(
            user_text=user_text,
            model=settings.gemini_questions_model,
            quantity=body.quantity,
            language=body.language,
            topic_titles=body.topic_titles,
            guidelines=guidelines,
            instructions=body.instructions,
        )
    except Exception as exc:
        logger.error(f"Question generation failed for {client_id}: {exc}", exc_info=True)
        raise HTTPException(status_code=502, detail="Error al generar las preguntas.")

    if not result:
        raise HTTPException(status_code=502, detail="El modelo no devolvió preguntas válidas.")

    # Preview enrichment: auto-match a product photo per question. Stored NEXT TO
    # `output` (never inside it) so the platform JSON stays byte-identical.
    # A Pinecone/embedding failure must never sink the generation itself.
    matches: list[dict] = []
    try:
        matches = await match_questions_to_dishes(client_id, result)
    except Exception as exc:
        logger.warning(f"Image matching failed for {client_id}: {exc}")

    output = json.dumps(result, ensure_ascii=False, indent=2)
    batch = repo.create_batch(
        notebook_id=notebook_id,
        client_id=client_id,
        source_ids=body.source_ids,
        topic_titles=body.topic_titles,
        config={
            "quantity": body.quantity,
            "language": body.language,
            "generated": len(result),
            **({"instructions": body.instructions.strip()} if body.instructions.strip() else {}),
        },
        output=output,
        image_matches=json.dumps(matches, ensure_ascii=False),
    )
    batch["image_match_summary"] = {"matched": len(matches), "total": len(result)}
    return batch


@router.post("/{client_id}/batches/{batch_id}/match-images")
async def match_images(client_id: str, batch_id: str):
    """Backfill/rerun photo matching for an existing batch (idempotent)."""
    batch = repo.get_batch(batch_id)
    if not batch or batch["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Batch no encontrado")
    try:
        questions = json.loads(batch["output"])
    except json.JSONDecodeError:
        raise HTTPException(status_code=422, detail="El output del batch no es JSON válido")

    matches = await match_questions_to_dishes(client_id, questions)
    updated = repo.update_batch_image_matches(batch_id, json.dumps(matches, ensure_ascii=False))
    updated["image_match_summary"] = {"matched": len(matches), "total": len(questions)}
    return updated


def _fetch_dishes_with_photo(client_id: str) -> list[dict]:
    """Client's dishes that have a photo, from the indexed Pinecone metadata.

    Broad query to sample the client's dishes (Pinecone has no "list all" in
    this client wrapper; a generic food query with high top_k works well).
    """
    from backend.ingestion.embedder import Embedder
    from backend.ingestion.pinecone_client import PineconeClient

    embedder = Embedder()
    pinecone = PineconeClient()
    vector = embedder.embed_query("plato producto del menú")
    matches = pinecone.query(client_id=client_id, query_vector=vector, top_k=60)

    dishes = []
    seen = set()
    for m in matches:
        meta = m.get("metadata", {})
        name = meta.get("dish_name")
        if name and meta.get("img_file_id") and name not in seen:
            seen.add(name)
            dishes.append({
                "name": name,
                "slug": meta.get("dish_slug", ""),
                "category": meta.get("category", ""),
                "img_file_id": meta["img_file_id"],
            })
    return dishes


@router.get("/{client_id}/dishes")
async def dishes_catalog(client_id: str):
    """Dish catalog (with photos) for the mission editor's image picker."""
    try:
        dishes = _fetch_dishes_with_photo(client_id)
    except Exception as exc:
        logger.error(f"dishes retrieval failed for {client_id}: {exc}")
        raise HTTPException(status_code=502, detail="Error al consultar los platos.")
    return {
        "dishes": [
            {
                "dish_name": d["name"],
                "dish_slug": d["slug"],
                "category": d["category"],
                "img_file_id": d["img_file_id"],
            }
            for d in sorted(dishes, key=lambda d: d["name"].lower())
        ]
    }


@router.get("/{client_id}/photo-quiz")
async def photo_quiz(client_id: str, count: int = 5):
    """Deterministic '¿Qué plato es?' questions: dish photo + 4 name options.

    No LLM involved — built straight from the indexed dish metadata, so the
    content is always true to the menu. Same shape as the platform contract,
    with the image attached as a sibling `image_matches` list.
    """
    import random

    if not 1 <= count <= 20:
        raise HTTPException(status_code=422, detail="count debe estar entre 1 y 20")

    try:
        dishes = _fetch_dishes_with_photo(client_id)
    except Exception as exc:
        logger.error(f"photo-quiz retrieval failed for {client_id}: {exc}")
        raise HTTPException(status_code=502, detail="Error al consultar los platos.")

    if len(dishes) < 4:
        raise HTTPException(status_code=404, detail="El cliente no tiene suficientes platos con foto.")

    random.shuffle(dishes)
    selected = dishes[:count]
    questions = []
    image_matches = []
    for i, dish in enumerate(selected, 1):
        same_cat = [d["name"] for d in dishes if d["name"] != dish["name"] and d["category"] == dish["category"]]
        others = [d["name"] for d in dishes if d["name"] != dish["name"] and d["name"] not in same_cat]
        random.shuffle(same_cat)
        random.shuffle(others)
        distractors = (same_cat + others)[:3]
        options = [{"text": {"es": dish["name"]}, "isValid": True}] + [
            {"text": {"es": n}, "isValid": False} for n in distractors
        ]
        random.shuffle(options)
        questions.append({
            "id": i,
            "text": {"es": "¿Qué plato es?"},
            "priority": 1,
            "difficulty": 1,
            "questionType": "photo",
            "options": options,
        })
        image_matches.append({
            "question_id": i,
            "img_file_id": dish["img_file_id"],
            "dish_name": dish["name"],
            "dish_slug": dish["slug"],
            "match_score": 1.0,
        })

    return {"questions": questions, "image_matches": image_matches}


@router.get("/{client_id}/batches")
async def batches(client_id: str):
    result = repo.list_batches(client_id)
    for b in result:
        try:
            total = len(json.loads(b["output"]))
        except (json.JSONDecodeError, TypeError):
            total = 0
        b["image_match_summary"] = {"matched": len(b.get("image_matches") or []), "total": total}
    return result


def _validate_platform_contract(questions) -> str | None:
    """Check the frozen platform JSON contract. Returns an error message or None.

    Tolerant on extras (id, questionType) but strict on what the platform needs:
    per question a non-empty text, exactly 4 options, exactly 1 isValid true.
    """
    if not isinstance(questions, list):
        return "El output debe ser un array de preguntas."
    for i, q in enumerate(questions, 1):
        if not isinstance(q, dict):
            return f"Pregunta {i}: no es un objeto."
        text = q.get("text")
        if not isinstance(text, dict) or not any(str(v).strip() for v in text.values()):
            return f"Pregunta {i}: falta el texto."
        options = q.get("options")
        if not isinstance(options, list) or len(options) != 4:
            return f"Pregunta {i}: debe tener exactamente 4 opciones."
        valid_count = 0
        for j, opt in enumerate(options, 1):
            if not isinstance(opt, dict):
                return f"Pregunta {i}, opción {j}: no es un objeto."
            otext = opt.get("text")
            if not isinstance(otext, dict) or not any(str(v).strip() for v in otext.values()):
                return f"Pregunta {i}, opción {j}: falta el texto."
            if opt.get("isValid") is True:
                valid_count += 1
        if valid_count != 1:
            return f"Pregunta {i}: debe tener exactamente 1 opción correcta (tiene {valid_count})."
    return None


@router.patch("/{client_id}/batches/{batch_id}")
async def update_batch(client_id: str, batch_id: str, body: BatchUpdate):
    batch = repo.get_batch(batch_id)
    if not batch or batch["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Batch no encontrado")
    if body.status and body.status not in ("draft", "reviewed", "exported"):
        raise HTTPException(status_code=422, detail="Estado inválido")

    output_len = None
    if body.output is not None:
        try:
            parsed = json.loads(body.output)
        except json.JSONDecodeError:
            raise HTTPException(status_code=422, detail="El output no es JSON válido")
        error = _validate_platform_contract(parsed)
        if error:
            raise HTTPException(status_code=422, detail=error)
        output_len = len(parsed)

    image_matches_json = None
    if body.image_matches is not None:
        for m in body.image_matches:
            qid = m.get("question_id")
            if not isinstance(qid, int) or qid < 1 or not isinstance(m.get("img_file_id"), str):
                raise HTTPException(
                    status_code=422,
                    detail="image_matches inválido: cada entrada necesita question_id (int >= 1) e img_file_id.",
                )
        image_matches_json = json.dumps(body.image_matches, ensure_ascii=False)

    config_json = None
    if body.config is not None:
        merged = {**(batch.get("config") or {}), **body.config}
        config_json = json.dumps(merged, ensure_ascii=False)

    updated = repo.update_batch(
        batch_id,
        output=body.output,
        status=body.status,
        image_matches=image_matches_json,
        config=config_json,
    )
    if output_len is None:
        try:
            output_len = len(json.loads(updated["output"]))
        except (json.JSONDecodeError, TypeError):
            output_len = 0
    updated["image_match_summary"] = {
        "matched": len(updated.get("image_matches") or []),
        "total": output_len,
    }
    return updated


@router.delete("/{client_id}/batches/{batch_id}")
async def delete_batch(client_id: str, batch_id: str):
    batch = repo.get_batch(batch_id)
    if not batch or batch["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Batch no encontrado")
    repo.delete_batch(batch_id)
    return {"status": "deleted", "id": batch_id}
