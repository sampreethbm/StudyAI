"""Study material endpoints: summaries, flashcards, and quizzes (structured JSON)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_study_service
from app.schemas.study import (
    FlashcardsRequest,
    FlashcardsResponse,
    QuizRequest,
    QuizResponse,
    StudyBundleResponse,
    SummaryRequest,
    SummaryResponse,
)
from app.services.study import StudyService

router = APIRouter(prefix="/documents/{document_id}", tags=["study"])


@router.get(
    "/study",
    response_model=StudyBundleResponse,
    summary="Fetch previously generated (cached) summary, flashcards, and quiz",
)
async def get_study_bundle(
    document_id: str,
    study: StudyService = Depends(get_study_service),
) -> StudyBundleResponse:
    return study.get_bundle(document_id)


@router.post(
    "/summary",
    response_model=SummaryResponse,
    summary="Generate a structured study summary for a document",
)
async def generate_summary(
    document_id: str,
    body: SummaryRequest | None = None,
    study: StudyService = Depends(get_study_service),
) -> SummaryResponse:
    return await study.generate_summary(document_id, body or SummaryRequest())


@router.post(
    "/flashcards",
    response_model=FlashcardsResponse,
    summary="Generate active-recall flashcards for a document",
)
async def generate_flashcards(
    document_id: str,
    body: FlashcardsRequest | None = None,
    study: StudyService = Depends(get_study_service),
) -> FlashcardsResponse:
    return await study.generate_flashcards(document_id, body or FlashcardsRequest())


@router.post(
    "/quiz",
    response_model=QuizResponse,
    summary="Generate a multiple-choice quiz with explanations for a document",
)
async def generate_quiz(
    document_id: str,
    body: QuizRequest | None = None,
    study: StudyService = Depends(get_study_service),
) -> QuizResponse:
    return await study.generate_quiz(document_id, body or QuizRequest())
