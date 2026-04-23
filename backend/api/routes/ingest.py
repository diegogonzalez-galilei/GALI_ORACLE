import logging

from fastapi import APIRouter, BackgroundTasks, HTTPException

from backend.api.models import IngestResponse
from backend.ingestion.pipeline import run_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/ingest", tags=["Ingestion"])


def _run_and_log(client_id: str) -> None:
    """Background task wrapper with error logging."""
    try:
        summary = run_pipeline(client_id=client_id)
        logger.info(f"Background ingestion complete for '{client_id}': {summary}")
    except Exception as exc:
        logger.error(f"Background ingestion failed for '{client_id}': {exc}", exc_info=True)


@router.post("/{client_id}", response_model=IngestResponse)
async def trigger_ingestion(client_id: str, background_tasks: BackgroundTasks):
    """
    Trigger the ingestion pipeline for a specific client.
    The pipeline runs in the background; this endpoint returns immediately.
    """
    background_tasks.add_task(_run_and_log, client_id)
    return IngestResponse(
        status="started",
        client_id=client_id,
        message=f"Ingestion pipeline started for client '{client_id}'. Check server logs for progress.",
    )


@router.post("/", response_model=IngestResponse)
async def trigger_all_ingestion(background_tasks: BackgroundTasks):
    """Trigger ingestion for ALL clients (full re-sync)."""
    background_tasks.add_task(_run_and_log, None)
    return IngestResponse(
        status="started",
        client_id="all",
        message="Ingestion pipeline started for all clients.",
    )
