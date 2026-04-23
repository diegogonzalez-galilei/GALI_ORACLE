"""
Google Drive API v3 client.

Handles authentication via Service Account and recursive folder traversal
to discover client menu items following the structure:

    ROOT/
    └── {client_name}/
        └── Scrap Menú/
            └── {category}/
                └── {subcategory}/      (optional level)
                    └── {dish_name}/
                        ├── {name}.txt
                        └── {name}.jpg
"""
import io
import logging
import re
from dataclasses import dataclass, field
from typing import Optional

from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.http import MediaIoBaseDownload

from backend.core.config import get_settings

logger = logging.getLogger(__name__)

SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]
MENU_FOLDER_NAME = "Scrapped Menu"


@dataclass
class DishFiles:
    client_id: str
    client_name: str
    category: str
    subcategory: Optional[str]
    dish_name: str
    dish_slug: str
    txt_file_id: Optional[str]
    img_file_id: Optional[str]
    img_drive_url: Optional[str]
    txt_modified: Optional[str]
    img_modified: Optional[str]


def _slugify(name: str) -> str:
    """Convert folder name to a safe slug for use as a Pinecone vector ID."""
    name = name.lower().strip()
    name = re.sub(r"[áàä]", "a", name)
    name = re.sub(r"[éèë]", "e", name)
    name = re.sub(r"[íìï]", "i", name)
    name = re.sub(r"[óòö]", "o", name)
    name = re.sub(r"[úùü]", "u", name)
    name = re.sub(r"[ñ]", "n", name)
    name = re.sub(r"[^a-z0-9]+", "_", name)
    return name.strip("_")


class DriveClient:
    def __init__(self):
        settings = get_settings()
        creds = service_account.Credentials.from_service_account_file(
            settings.google_drive_credentials,
            scopes=SCOPES,
        )
        self._service = build("drive", "v3", credentials=creds)
        self._root_folder_id = settings.google_drive_root_folder_id

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def list_client_folders(self) -> list[dict]:
        """Return all top-level client folders under the root."""
        return self._list_subfolders(self._root_folder_id)

    def discover_dishes(self, client_folder_id: str, client_name: str) -> list[DishFiles]:
        """
        Recursively walk a client folder and return one DishFiles per dish.
        Expects: client/ → Scrap Menú/ → category/ → [subcategory/] → dish/
        """
        client_id = _slugify(client_name)
        menu_folder = self._find_subfolder(client_folder_id, MENU_FOLDER_NAME)
        if menu_folder is None:
            logger.warning(f"No '{MENU_FOLDER_NAME}' folder found for client '{client_name}'")
            return []

        dishes: list[DishFiles] = []
        for cat_folder in self._list_subfolders(menu_folder["id"]):
            self._walk_category(
                folder=cat_folder,
                client_id=client_id,
                client_name=client_name,
                category=cat_folder["name"],
                subcategory=None,
                dishes=dishes,
            )
        return dishes

    def download_file_bytes(self, file_id: str) -> bytes:
        """Download a file from Drive and return its raw bytes."""
        request = self._service.files().get_media(fileId=file_id)
        buffer = io.BytesIO()
        downloader = MediaIoBaseDownload(buffer, request)
        done = False
        while not done:
            _, done = downloader.next_chunk()
        return buffer.getvalue()

    def download_text(self, file_id: str) -> str:
        """Download a text file and decode as UTF-8."""
        return self.download_file_bytes(file_id).decode("utf-8", errors="replace")

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _list_subfolders(self, parent_id: str) -> list[dict]:
        query = (
            f"'{parent_id}' in parents "
            f"and mimeType = 'application/vnd.google-apps.folder' "
            f"and trashed = false"
        )
        return self._paginate(query, fields="id,name,modifiedTime")

    def _list_files(self, parent_id: str) -> list[dict]:
        query = (
            f"'{parent_id}' in parents "
            f"and mimeType != 'application/vnd.google-apps.folder' "
            f"and trashed = false"
        )
        return self._paginate(query, fields="id,name,mimeType,modifiedTime")

    def _find_subfolder(self, parent_id: str, name: str) -> Optional[dict]:
        for folder in self._list_subfolders(parent_id):
            if folder["name"].strip().lower() == name.strip().lower():
                return folder
        return None

    def _paginate(self, query: str, fields: str) -> list[dict]:
        results = []
        page_token = None
        while True:
            response = (
                self._service.files()
                .list(
                    q=query,
                    fields=f"nextPageToken, files({fields})",
                    pageToken=page_token,
                )
                .execute()
            )
            results.extend(response.get("files", []))
            page_token = response.get("nextPageToken")
            if not page_token:
                break
        return results

    def _walk_category(
        self,
        folder: dict,
        client_id: str,
        client_name: str,
        category: str,
        subcategory: Optional[str],
        dishes: list[DishFiles],
    ) -> None:
        """
        Recursively explore category/subcategory folders.
        A folder is a "dish folder" when it contains .txt or .jpg files.
        """
        files = self._list_files(folder["id"])
        subfolders = self._list_subfolders(folder["id"])

        has_files = bool(files)

        if has_files:
            # This folder is a dish folder
            dish_name = folder["name"]
            dish_slug = _slugify(dish_name)
            txt_file = next((f for f in files if f["name"].endswith(".txt")), None)
            img_file = next(
                (f for f in files if f["name"].lower().endswith((".jpg", ".jpeg", ".png", ".webp"))),
                None,
            )
            dishes.append(
                DishFiles(
                    client_id=client_id,
                    client_name=client_name,
                    category=category,
                    subcategory=subcategory,
                    dish_name=dish_name,
                    dish_slug=dish_slug,
                    txt_file_id=txt_file["id"] if txt_file else None,
                    img_file_id=img_file["id"] if img_file else None,
                    img_drive_url=(
                        f"https://drive.google.com/uc?id={img_file['id']}"
                        if img_file
                        else None
                    ),
                    txt_modified=txt_file.get("modifiedTime") if txt_file else None,
                    img_modified=img_file.get("modifiedTime") if img_file else None,
                )
            )

        # Recurse into subfolders (subcategories or more dish folders)
        for sub in subfolders:
            next_subcategory = sub["name"] if not has_files else subcategory
            self._walk_category(
                folder=sub,
                client_id=client_id,
                client_name=client_name,
                category=category,
                subcategory=next_subcategory if not has_files else subcategory,
                dishes=dishes,
            )
