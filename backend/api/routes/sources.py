"""
Source management: upload files, paste text, import scraped menus, list per client.

Every source ends up with persisted normalized_text — the base for topics,
question batches and (chunked + embedded) chat retrieval.
"""
import logging
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, UploadFile

from backend.core.config import get_settings
from backend.db import repo
from backend.db.database import ensure_client_and_notebook
from backend.ingestion.extractor import EXTENSION_MIME, extract_text

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/sources", tags=["Sources"])

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

SOURCE_TYPE_BY_MIME = {
    "application/pdf": "uploaded_pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "uploaded_doc",
    "text/plain": "uploaded_doc",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "uploaded_sheet",
    "application/vnd.ms-excel": "uploaded_sheet",
    "text/csv": "uploaded_sheet",
}


def _index_source_bg(source_id: str) -> None:
    """Chunk + embed + upsert a ready source into Pinecone (background)."""
    try:
        from backend.ingestion.chunker import index_source
        index_source(source_id)
    except Exception as exc:
        logger.error(f"Indexing failed for source {source_id}: {exc}", exc_info=True)


@router.get("/clients")
async def clients():
    """List clients known to the Codex DB."""
    from backend.db.database import list_clients
    return list_clients()


@router.get("/{client_id}")
async def list_for_client(client_id: str):
    ensure_client_and_notebook(client_id)
    return repo.list_sources(client_id)


@router.get("/{client_id}/{source_id}/text")
async def source_text(client_id: str, source_id: str):
    source = repo.get_source(source_id)
    if not source or source["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Fuente no encontrada")
    return {"id": source_id, "title": source["title"], "normalized_text": source["normalized_text"] or ""}


@router.post("/{client_id}/upload")
async def upload_file(
    client_id: str,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
):
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Archivo demasiado grande (máx 25 MB)")

    # Extension first: browsers are inconsistent about the content_type they send
    # for spreadsheets (e.g. some tag .csv as "application/vnd.ms-excel").
    mime = EXTENSION_MIME.get(Path(file.filename or "").suffix.lower()) or file.content_type or ""
    if mime not in SOURCE_TYPE_BY_MIME:
        raise HTTPException(status_code=415, detail="Formato no soportado. Sube PDF, DOCX, TXT, XLSX, XLS o CSV.")

    notebook_id = ensure_client_and_notebook(client_id)

    settings = get_settings()
    uploads_dir = Path(settings.uploads_dir) / client_id
    uploads_dir.mkdir(parents=True, exist_ok=True)

    source = repo.create_source(
        notebook_id=notebook_id,
        client_id=client_id,
        source_type=SOURCE_TYPE_BY_MIME[mime],
        title=title or (file.filename or "Documento"),
        metadata={"filename": file.filename, "mime_type": mime, "size_bytes": len(data)},
    )

    raw_path = uploads_dir / f"{source['id']}{Path(file.filename or '').suffix.lower()}"
    raw_path.write_bytes(data)
    repo.update_source(source["id"], raw_uri=str(raw_path))

    try:
        text = extract_text(data, mime)
    except Exception as exc:
        logger.error(f"Extraction failed for {file.filename}: {exc}", exc_info=True)
        repo.update_source(source["id"], status="failed")
        raise HTTPException(status_code=422, detail="No se pudo extraer texto del archivo.")

    if not text.strip():
        repo.update_source(source["id"], status="failed")
        raise HTTPException(status_code=422, detail="El archivo no contiene texto extraíble.")

    repo.update_source(source["id"], normalized_text=text, status="ready")
    background_tasks.add_task(_index_source_bg, source["id"])
    return repo.get_source(source["id"])


@router.post("/{client_id}/paste")
async def paste_text(
    client_id: str,
    background_tasks: BackgroundTasks,
    payload: dict,
):
    text = (payload.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail="El texto está vacío.")
    title = (payload.get("title") or "").strip() or "Texto pegado"

    notebook_id = ensure_client_and_notebook(client_id)
    source = repo.create_source(
        notebook_id=notebook_id,
        client_id=client_id,
        source_type="pasted_text",
        title=title,
        normalized_text=text,
        status="ready",
        metadata={"chars": len(text)},
    )
    background_tasks.add_task(_index_source_bg, source["id"])
    return source


@router.post("/{client_id}/import-menu")
async def import_scraped_menu(client_id: str, background_tasks: BackgroundTasks):
    """
    Import the client's scraped menu from Drive as a single structured source.
    Reuses DriveClient dish discovery (same folders the oracle pipeline reads).
    """
    from backend.ingestion.drive_client import DriveClient

    drive = DriveClient()
    folders = drive.list_client_folders()
    folder = next(
        (f for f in folders if _slug(f["name"]) == client_id),
        None,
    )
    if not folder:
        raise HTTPException(status_code=404, detail=f"No hay carpeta en Drive para '{client_id}'")

    dishes = drive.discover_dishes(folder["id"], folder["name"])
    if not dishes:
        raise HTTPException(status_code=404, detail="No se encontraron platos en el Drive del cliente.")

    lines = []
    for dish in dishes:
        desc = ""
        if dish.txt_file_id:
            try:
                desc = drive.download_text(dish.txt_file_id)
            except Exception:
                desc = ""
        section = f"{dish.category}{' / ' + dish.subcategory if dish.subcategory else ''}"
        lines.append(f"[{section}] {dish.dish_name}\n{desc}".strip())

    text = "\n\n".join(lines)
    notebook_id = ensure_client_and_notebook(client_id, folder["name"])
    source = repo.create_source(
        notebook_id=notebook_id,
        client_id=client_id,
        source_type="scraped_menu",
        title=f"Menú scrapeado · {folder['name']}",
        normalized_text=text,
        status="ready",
        metadata={"dishes": len(dishes), "drive_folder_id": folder["id"]},
    )
    background_tasks.add_task(_index_source_bg, source["id"])
    return source


@router.post("/{client_id}/import-menu-data")
async def import_menu_data(client_id: str, background_tasks: BackgroundTasks, payload: dict):
    """
    Import a scraped menu pushed as structured JSON (used by local scrapers, e.g. Justo).
    payload: {"title": str, "items": [{category, subcategory?, name, price?, description?, modifiers?}]}
    """
    items = payload.get("items") or []
    if not items:
        raise HTTPException(status_code=422, detail="Sin items para importar.")
    title = payload.get("title") or "Menú scrapeado"

    lines = []
    for it in items:
        section = it.get("category") or "General"
        if it.get("subcategory"):
            section += f" / {it['subcategory']}"
        parts = [f"[{section}] {it.get('name', 'Producto')}"]
        if it.get("price"):
            parts.append(f"Precio: {it['price']}")
        if it.get("description"):
            parts.append(f"Descripción: {it['description']}")
        if it.get("modifiers"):
            parts.append(f"Adiciones: {it['modifiers']}")
        lines.append("\n".join(parts))

    text = "\n\n".join(lines)
    notebook_id = ensure_client_and_notebook(client_id)
    source = repo.create_source(
        notebook_id=notebook_id,
        client_id=client_id,
        source_type="scraped_menu",
        title=title,
        normalized_text=text,
        status="ready",
        metadata={"items": len(items), "import": "json_push"},
    )
    background_tasks.add_task(_index_source_bg, source["id"])
    return source


@router.delete("/{client_id}/{source_id}")
async def archive(client_id: str, source_id: str):
    source = repo.get_source(source_id)
    if not source or source["client_id"] != client_id:
        raise HTTPException(status_code=404, detail="Fuente no encontrada")
    repo.archive_source(source_id)
    return {"status": "archived", "id": source_id}


def _slug(name: str) -> str:
    import re
    name = name.lower().strip()
    for src, dst in [("á", "a"), ("é", "e"), ("í", "i"), ("ó", "o"), ("ú", "u"), ("ñ", "n"), ("ü", "u")]:
        name = name.replace(src, dst)
    return re.sub(r"[^a-z0-9]+", "_", name).strip("_")
