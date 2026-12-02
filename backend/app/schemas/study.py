"""Pydantic models for Phase 4 study materials (summaries, flashcards, quizzes)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

SummaryLength = Literal["concise", "detailed"]
DifficultyLevel = Literal["easy", "medium", "hard"]
QuizDifficulty = Literal["easy", "medium", "hard", "mixed"]


# --- Summary -----------------------------------------------------------------
class SummaryRequest(BaseModel):
    length: SummaryLength = "detailed"
    force_refresh: bool = False


class SummarySection(BaseModel):
    heading: str
    points: list[str] = Field(min_length=1)
    source_labels: list[str] = Field(default_factory=list)


class KeyTerm(BaseModel):
    term: str
    definition: str
    source_label: str | None = None


class SummaryContent(BaseModel):
    """Structured JSON schema returned by Gemini for document summaries."""

    title: str
    overview: str
    sections: list[SummarySection] = Field(min_length=1)
    key_terms: list[KeyTerm] = Field(default_factory=list)
    takeaways: list[str] = Field(default_factory=list)


class SummaryResponse(BaseModel):
    document_id: str
    length: SummaryLength
    summary: SummaryContent
    generated_at: datetime
    cached: bool = False


# --- Flashcards --------------------------------------------------------------
class FlashcardsRequest(BaseModel):
    count: int = Field(default=10, ge=3, le=30)
    topic: str | None = Field(default=None, max_length=200)
    force_refresh: bool = False


class FlashcardDraft(BaseModel):
    """Schema requested from the LLM (IDs are assigned server-side)."""

    front: str
    back: str
    hint: str | None = None
    source_label: str
    difficulty: DifficultyLevel = "medium"


class FlashcardsPayload(BaseModel):
    cards: list[FlashcardDraft] = Field(min_length=1)


class Flashcard(FlashcardDraft):
    id: str


class FlashcardsResponse(BaseModel):
    document_id: str
    topic: str | None = None
    cards: list[Flashcard]
    generated_at: datetime
    cached: bool = False


# --- Quiz --------------------------------------------------------------------
class QuizRequest(BaseModel):
    count: int = Field(default=8, ge=3, le=20)
    difficulty: QuizDifficulty = "mixed"
    topic: str | None = Field(default=None, max_length=200)
    force_refresh: bool = False


class QuizQuestionDraft(BaseModel):
    """Schema requested from the LLM (IDs are assigned server-side)."""

    question: str
    options: list[str] = Field(min_length=4, max_length=4)
    correct_index: int = Field(ge=0, le=3)
    explanation: str
    source_label: str
    difficulty: DifficultyLevel = "medium"

    @field_validator("options")
    @classmethod
    def _clean_options(cls, value: list[str]) -> list[str]:
        return [opt.strip() for opt in value]


class QuizPayload(BaseModel):
    questions: list[QuizQuestionDraft] = Field(min_length=1)


class QuizQuestion(QuizQuestionDraft):
    id: str


class QuizResponse(BaseModel):
    document_id: str
    difficulty: QuizDifficulty
    topic: str | None = None
    questions: list[QuizQuestion]
    generated_at: datetime
    cached: bool = False


# --- Combined cached bundle --------------------------------------------------
class StudyBundleResponse(BaseModel):
    """Latest cached study artifacts for a document (null if not yet generated)."""

    document_id: str
    summary: SummaryResponse | None = None
    flashcards: FlashcardsResponse | None = None
    quiz: QuizResponse | None = None
