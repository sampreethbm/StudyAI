"""Pydantic models for the Phase 3 RAG chat API."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

ChatRole = Literal["user", "assistant"]


class Citation(BaseModel):
    """A retrieved document passage cited in an assistant reply."""

    index: int = Field(ge=1, description="1-based citation marker corresponding to [index]")
    chunk_id: str
    page: int
    source_label: str  # e.g. "Page 4" or "Slide 7"
    excerpt: str
    score: float


class ChatHistoryMessage(BaseModel):
    """Lightweight prior message sent by the client for conversational context."""

    role: ChatRole
    content: str = Field(min_length=1, max_length=16000)


class ChatMessage(BaseModel):
    """Persisted chat turn stored per document."""

    id: str
    role: ChatRole
    content: str
    citations: list[Citation] = Field(default_factory=list)
    created_at: datetime


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list[ChatHistoryMessage] | None = Field(default=None, max_length=30)
    top_k: int = Field(default=6, ge=1, le=15)


class ChatResponse(BaseModel):
    document_id: str
    message: ChatMessage


class ChatHistoryResponse(BaseModel):
    document_id: str
    messages: list[ChatMessage]
