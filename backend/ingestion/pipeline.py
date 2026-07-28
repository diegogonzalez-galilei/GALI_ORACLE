"""
Ingestion pipeline.

Orchestrates the full flow for a single client:
    1. Traverse Google Drive to find dish folders
    2. For each dish, check if it needs re-embedding (incremental sync)
    3. Download TXT and image files
    4. Generate Gemini Embedding 2 vectors (text, image, combined)
    5. Upsert vectors + metadata into Pinecone (client namespace)

CLI usage:
    python -m backend.ingestion.pipeline --client cliente_a
    python -m backend.ingestion.pipeline  # processes all clients
"""
import argparse
import logging
import sys
import time
from dataclasses import asdict

from backend.ingestion.drive_client import DriveClient, DishFiles
from backend.ingestion.embedder import Embedder
from backend.ingestion.pinecone_client import PineconeClient

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

# Delay between dishes to avoid hitting Gemini rate limits (requests/min)
RATE_LIMIT_DELAY_SECONDS = 0.5


def _needs_update(existing_meta: dict | None, dish: DishFiles) -> bool:
    """Return True if the dish files are newer than what's stored in Pinecone."""
    if existing_meta is None:
        return True
    stored_txt = existing_meta.get("txt_modified")
    stored_img = existing_meta.get("img_modified")
    return stored_txt != dish.txt_modified or stored_img != dish.img_modified


# Only these fields ever get exposed as the dish "description" — never the
# raw txt blob, which also carries the shared "Adiciones" modifier list
# (near-identical across every dish) and leaked into every citation/card.
_TXT_LABELS = ("Producto", "Precio", "Desc", "Adiciones", "Img")


def _parse_dish_txt(text: str) -> dict[str, str]:
    """Extract labeled fields (Producto/Precio/Desc/Adiciones/Img) from a scraper .txt file."""
    fields: dict[str, str] = {}
    for line in text.splitlines():
        key, sep, val = line.partition(":")
        key = key.strip()
        if sep and key in _TXT_LABELS:
            fields[key] = val.strip()
    return fields


def _build_metadata(dish: DishFiles, description: str = "", price: str = "") -> dict:
    return {
        "client_id": dish.client_id,
        "client_name": dish.client_name,
        "category": dish.category or "",
        "subcategory": dish.subcategory or "",
        "dish_name": dish.dish_name,
        "dish_slug": dish.dish_slug,
        "img_file_id": dish.img_file_id or "",
        "description": description[:1500],
        "price": price,
        "txt_modified": dish.txt_modified or "",
        "img_modified": dish.img_modified or "",
    }


def run_pipeline(client_id: str | None = None, force: bool = False) -> dict:
    """
    Run the ingestion pipeline.

    Args:
        client_id: Specific client slug to process. If None, processes all clients.

    Returns:
        Summary dict with counts per client.
    """
    drive = DriveClient()
    embedder = Embedder()
    pinecone = PineconeClient()

    client_folders = drive.list_client_folders()
    if not client_folders:
        logger.warning("No client folders found under root folder.")
        return {}

    summary = {}

    for folder in client_folders:
        folder_client_id = _slugify_name(folder["name"])

        # Skip if a specific client was requested and this isn't it
        if client_id and folder_client_id != client_id:
            continue

        logger.info(f"Processing client: {folder['name']} (id={folder_client_id})")
        if force:
            logger.info(f"  Force flag set — clearing existing vectors for '{folder_client_id}'")
            pinecone.delete_namespace(folder_client_id)
        dishes = drive.discover_dishes(folder["id"], folder["name"])

        processed = skipped = errors = 0

        for dish in dishes:
            try:
                existing_meta = pinecone.get_existing_metadata(dish.client_id, dish.dish_slug)

                if not _needs_update(existing_meta, dish):
                    logger.debug(f"  Skipping '{dish.dish_name}' (no changes detected)")
                    skipped += 1
                    continue

                logger.info(f"  Embedding '{dish.dish_name}' [{dish.category} / {dish.subcategory or '—'}]")

                # Skip dishes with no usable files
                if not dish.txt_file_id and not dish.img_file_id:
                    logger.debug(f"  Skipping '{dish.dish_name}' (no txt or image files)")
                    skipped += 1
                    continue

                # Download files
                text_content = None
                image_bytes = None

                if dish.txt_file_id:
                    text_content = drive.download_text(dish.txt_file_id)

                if dish.img_file_id:
                    image_bytes = drive.download_file_bytes(dish.img_file_id)

                # Generate embeddings
                text_vector = None
                image_vector = None
                combined_vector = None

                if text_content:
                    text_vector = embedder.embed_text(text_content)

                if image_bytes:
                    image_vector = embedder.embed_image(image_bytes)

                if text_content and image_bytes:
                    combined_vector = embedder.embed_text_and_image(text_content, image_bytes)

                # Upsert into Pinecone — description/price come from the parsed
                # txt fields only, never the raw file (see _parse_dish_txt).
                parsed_txt = _parse_dish_txt(text_content) if text_content else {}
                metadata = _build_metadata(
                    dish,
                    description=parsed_txt.get("Desc", ""),
                    price=parsed_txt.get("Precio", ""),
                )
                pinecone.upsert_dish(
                    client_id=dish.client_id,
                    dish_slug=dish.dish_slug,
                    metadata=metadata,
                    text_vector=text_vector,
                    image_vector=image_vector,
                    combined_vector=combined_vector,
                )

                processed += 1
                time.sleep(RATE_LIMIT_DELAY_SECONDS)

            except Exception as exc:
                logger.error(f"  ERROR processing '{dish.dish_name}': {exc}")
                errors += 1

        result = {"processed": processed, "skipped": skipped, "errors": errors, "total": len(dishes)}
        summary[folder_client_id] = result
        logger.info(
            f"Client '{folder_client_id}' done — "
            f"processed={processed}, skipped={skipped}, errors={errors}"
        )

    return summary


def _slugify_name(name: str) -> str:
    import re
    name = name.lower().strip()
    for src, dst in [("á","a"),("é","e"),("í","i"),("ó","o"),("ú","u"),("ñ","n"),("ü","u")]:
        name = name.replace(src, dst)
    return re.sub(r"[^a-z0-9]+", "_", name).strip("_")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Galilei Oracle — Ingestion Pipeline")
    parser.add_argument(
        "--client",
        type=str,
        default=None,
        help="Client ID to process (e.g. cliente_a). Omit to process all clients.",
    )
    parser.add_argument(
        "--list-clients",
        action="store_true",
        help="List available client slugs and exit.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Delete existing vectors before re-indexing.",
    )
    args = parser.parse_args()

    if args.list_clients:
        drive = DriveClient()
        folders = drive.list_client_folders()
        print("\nAvailable clients:")
        for f in folders:
            print(f"  slug={_slugify_name(f['name'])}  name='{f['name']}'  id={f['id']}")
        sys.exit(0)

    summary = run_pipeline(client_id=args.client, force=args.force)

    print("\n=== Ingestion Summary ===")
    for cid, stats in summary.items():
        print(f"  {cid}: {stats}")

    has_errors = any(s["errors"] > 0 for s in summary.values())
    sys.exit(1 if has_errors else 0)
