import logging

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from backend.ingestion.drive_client import DriveClient

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/images", tags=["Images"])

_drive: DriveClient | None = None


def _get_drive() -> DriveClient:
    global _drive
    if _drive is None:
        _drive = DriveClient()
    return _drive


@router.get("/{file_id}")
async def proxy_image(file_id: str):
    try:
        image_bytes = _get_drive().download_file_bytes(file_id)
        return Response(
            content=image_bytes,
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except Exception as exc:
        logger.error(f"Image proxy failed for {file_id}: {exc}")
        raise HTTPException(status_code=404, detail="Imagen no encontrada")
