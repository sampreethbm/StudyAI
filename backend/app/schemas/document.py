"""Pydantic models for the documents API (the public contract with the frontend)."""

from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class FileType(str, Enum):
    PDF = "pdf"
    PPTX = "pptx"


class DocumentStatus(str, Enum):
    QUEUED = "queued"
    PARSING = "parsing"
    CHUNKING = "chunking"
    EMBEDDING = "embedding"
    READY = "ready"
    FAILED = "failed"

    @property
    def is_terminal(self) -> bool:
        return self in (DocumentStatus.READY, DocumentStatus.FAILED)


class DocumentRecord(BaseModel):
    """Persisted metadata + processing state for one uploaded document."""

    id: str
    filename: str
    file_type: FileType
    size_bytes: int
    status: DocumentStatus = DocumentStatus.QUEUED
    progress: int = Field(default=0, ge=0, le=100, description="0-100 overall progress")
    stage_message: str = "Waiting in queue"
    error: str | None = None
    page_count: int | None = None
    chunk_count: int | None = None
    char_count: int | None = None
    warnings: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class DocumentUploadResponse(BaseModel):
    document: DocumentRecord
    status_url: str


class DocumentListResponse(BaseModel):
    documents: list[DocumentRecord]


# --- Semantic search (used by Phase 3 RAG; exposed now for verification) ----
class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=20)


class SearchHit(BaseModel):
    chunk_id: str
    text: str
    score: float
    page: int
    source_label: str  # e.g. "Page 4" or "Slide 7"


class SearchResponse(BaseModel):
    document_id: str
    query: str
    hits: list[SearchHit]
