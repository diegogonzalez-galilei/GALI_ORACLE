import logging
from collections import OrderedDict

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from backend.ingestion.drive_client import DriveClient

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/images", tags=["Images"])

_drive: DriveClient | None = None

# In-memory LRU cache: Drive round-trips took seconds per photo and made the
# game images pop in late. ~200 photos × ~100KB ≈ 20MB, well within budget.
_CACHE_MAX_ITEMS = 300
_cache: OrderedDict[str, bytes] = OrderedDict()


def _get_drive() -> DriveClient:
    global _drive
    if _drive is None:
        _drive = DriveClient()
    return _drive


@router.get("/{file_id}")
async def proxy_image(file_id: str):
    cached = _cache.get(file_id)
    if cached is not None:
        _cache.move_to_end(file_id)
        return Response(
            content=cached,
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    try:
        image_bytes = _get_drive().download_file_bytes(file_id)
    except Exception as exc:
        logger.error(f"Image proxy failed for {file_id}: {exc}")
        raise HTTPException(status_code=404, detail="Imagen no encontrada")

    _cache[file_id] = image_bytes
    if len(_cache) > _CACHE_MAX_ITEMS:
        _cache.popitem(last=False)
    return Response(
        content=image_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )
