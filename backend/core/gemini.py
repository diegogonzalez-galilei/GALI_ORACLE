"""Thin async Gemini REST helper (same pattern as chat.py — REST avoids gRPC issues)."""
import json
import logging
import re

import httpx

from backend.core.config import get_settings

logger = logging.getLogger(__name__)


async def generate_json(
    model: str,
    system_instruction: str,
    user_text: str,
    temperature: float = 0.3,
    max_output_tokens: int = 8192,
    retries: int = 2,
) -> object:
    """Call Gemini generateContent expecting a JSON response; returns the parsed object.

    Retries on transient network errors and malformed JSON. As a last resort,
    salvages complete items from a truncated JSON array.
    """
    settings = get_settings()
    payload = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": user_text}]}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_output_tokens,
            "responseMimeType": "application/json",
        },
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    last_exc: Exception | None = None
    text = ""
    for attempt in range(1, retries + 2):
        try:
            # API key via header, not query param — keeps it out of httpx request logs
            async with httpx.AsyncClient(timeout=300) as client:
                resp = await client.post(url, headers={"x-goog-api-key": settings.gemini_api_key}, json=payload)
            resp.raise_for_status()
            candidate = resp.json()["candidates"][0]
            finish = candidate.get("finishReason", "")
            if finish and finish != "STOP":
                logger.warning(f"Gemini finishReason={finish} (attempt {attempt})")
            text = candidate["content"]["parts"][0]["text"]
            return parse_json_loose(text)
        except (httpx.HTTPError, KeyError, json.JSONDecodeError) as exc:
            last_exc = exc
            logger.warning(f"generate_json attempt {attempt} failed: {type(exc).__name__}: {exc}")

    # Last resort: salvage complete items from a truncated array
    if text:
        salvaged = salvage_truncated_array(text)
        if salvaged:
            logger.warning(f"Salvaged {len(salvaged)} complete items from truncated JSON")
            return salvaged
    raise last_exc  # type: ignore[misc]


def parse_json_loose(text: str) -> object:
    """Parse JSON, tolerating markdown fences the model sometimes adds."""
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.MULTILINE).strip()
    return json.loads(text)


def salvage_truncated_array(text: str) -> list | None:
    """Recover the complete objects from a JSON array that was cut mid-stream.

    Walks the text tracking brace depth (string-aware) and records the offset
    where each top-level object closes; then parses up to the last clean close.
    """
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
    start = text.find("[")
    if start == -1:
        return None

    depth = 0
    in_string = False
    escape = False
    last_complete = -1
    for i in range(start + 1, len(text)):
        ch = text[i]
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = in_string
            continue
        if ch == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                last_complete = i

    if last_complete == -1:
        return None
    try:
        result = json.loads(text[start:last_complete + 1] + "]")
        return result if isinstance(result, list) and result else None
    except json.JSONDecodeError:
        return None
