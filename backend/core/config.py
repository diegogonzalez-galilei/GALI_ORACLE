from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Pinecone
    pinecone_api_key: str
    pinecone_index_name: str = "galilei-menu"
    pinecone_environment: str = "us-east-1"

    # Gemini
    gemini_api_key: str
    gemini_embedding_model: str = "gemini-embedding-2-preview"
    gemini_chat_model: str = "gemini-2.0-flash"

    # Google Drive
    google_drive_credentials: str = "./credentials/service_account.json"
    google_drive_root_folder_id: str

    # App
    environment: str = "development"
    port: int = 8000
    log_level: str = "INFO"

    # Storage
    sqlite_path: str = "./data/codex.db"
    uploads_dir: str = "./data/uploads"

    # Question generation
    gemini_questions_model: str = "gemini-3.1-pro-preview"

    # Topic map (TOC extraction is an easy task — the pro/thinking model takes
    # minutes on it and the UI looks frozen; flash does it in seconds)
    gemini_topics_model: str = "gemini-2.5-flash"


@lru_cache
def get_settings() -> Settings:
    return Settings()
