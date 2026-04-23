from typing import Optional
from pydantic import BaseModel


# --- Chat ---

class ChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class ChatRequest(BaseModel):
    message: str
    history: list[ChatMessage] = []


class DishResult(BaseModel):
    dish_name: str
    category: str
    subcategory: str
    img_file_id: str = ""
    description: str = ""
    score: float


class ChatResponse(BaseModel):
    reply: str
    dishes: list[DishResult] = []


# --- Ingestion ---

class IngestResponse(BaseModel):
    status: str
    client_id: str
    message: str


class IngestStatus(BaseModel):
    client_id: str
    processed: int
    skipped: int
    errors: int
    total: int


# --- Health ---

class HealthResponse(BaseModel):
    status: str
    environment: str
