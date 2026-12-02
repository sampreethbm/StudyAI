"""Phase 4 study material generation: summaries, flashcards, and quizzes.

Uses Gemini structured JSON output validated by Pydantic schemas and caches
generated artifacts per document on disk under `data/documents/<id>/study/`.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel

from app.core.config import Settings
from app.core.exceptions import DocumentNotReadyError
from app.schemas.document import DocumentRecord, DocumentStatus
from app.schemas.study import (
    Flashcard,
    FlashcardsPayload,
    FlashcardsRequest,
    FlashcardsResponse,
    QuizPayload,
    QuizQuestion,
    QuizRequest,
    QuizResponse,
    StudyBundleResponse,
    SummaryContent,
    SummaryRequest,
    SummaryResponse,
)
from app.services.chunking import Chunk
from app.services.document_repository import DocumentRepository, utcnow
from app.services.ingestion import IngestionService
from app.services.llm import LLMClient
from app.services.vector_store import FaissVectorStore

logger = logging.getLogger(__name__)

_MAX_CONTEXT_CHARS = 60_000
_M = TypeVar("_M", bound=BaseModel)


def _normalize_topic(topic: str | None) -> str | None:
    if topic is None:
        return None
    cleaned = topic.strip()
    return cleaned or None


def _sample_chunks(chunks: list[Chunk], max_chars: int) -> list[Chunk]:
    """Select chunks fitting within `max_chars`, evenly distributed across the document."""
    total = sum(len(c.text) for c in chunks)
    if total <= max_chars or len(chunks) <= 1:
        return chunks

    avg_len = max(total / len(chunks), 1)
    target_count = max(1, int(max_chars / avg_len))
    if target_count >= len(chunks):
        return chunks

    step = (len(chunks) - 1) / max(target_count - 1, 1)
    selected: list[Chunk] = []
    used: set[int] = set()
    budget = 0
    for i in range(target_count):
        idx = min(round(i * step), len(chunks) - 1)
        if idx in used:
            continue
        chunk = chunks[idx]
        if selected and budget + len(chunk.text) > max_chars:
            break
        used.add(idx)
        selected.append(chunk)
        budget += len(chunk.text)
    return selected


def _format_chunks(chunks: list[Chunk]) -> str:
    return "\n\n".join(f"[{c.source_label}]\n{c.text}" for c in chunks)


class StudyService:
    STUDY_DIR = "study"

    def __init__(
        self,
        settings: Settings,
        repository: DocumentRepository,
        vector_store: FaissVectorStore,
        ingestion: IngestionService,
        llm_factory: Callable[[], LLMClient],
    ) -> None:
        self.settings = settings
        self.repo = repository
        self.store = vector_store
        self.ingestion = ingestion
        self._llm_factory = llm_factory
        self._llm: LLMClient | None = None
        self._lock = asyncio.Lock()

    @property
    def llm(self) -> LLMClient:
        if self._llm is None:
            self._llm = self._llm_factory()
        return self._llm

    # --- Helpers -------------------------------------------------------------
    def _require_ready(self, document_id: str) -> DocumentRecord:
        record = self.repo.get(document_id)
        if record.status != DocumentStatus.READY:
            raise DocumentNotReadyError(f"Document is not ready yet (status: {record.status.value}).")
        return record

    def _study_dir(self, document_id: str) -> Path:
        return self.repo.dir_for(document_id) / self.STUDY_DIR

    def _read_cache(self, path: Path, model: type[_M]) -> _M | None:
        if not path.exists():
            return None
        try:
            return model.model_validate_json(path.read_text(encoding="utf-8"))
        except Exception as exc:
            logger.warning("Ignoring unreadable cached study artifact %s: %s", path, exc)
            return None

    async def _write_cache(self, path: Path, model: BaseModel) -> None:
        async with self._lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(model.model_dump(mode="json"), indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(path)

    async def _build_context(self, document_id: str, topic: str | None = None) -> str:
        if topic:
            query_vec = await self.ingestion.embedder.embed_query(topic)
            hits = self.store.search(document_id, query_vec, top_k=14)
            chunks = sorted((h.chunk for h in hits), key=lambda c: c.index)
        else:
            chunks = self.store.get_chunks(document_id)
        sampled = _sample_chunks(chunks, _MAX_CONTEXT_CHARS)
        return _format_chunks(sampled)

    # --- Bundle read ---------------------------------------------------------
    def get_bundle(self, document_id: str) -> StudyBundleResponse:
        self.repo.get(document_id)
        d = self._study_dir(document_id)

        # Pick the most recently generated summary (detailed or concise).
        summary: SummaryResponse | None = None
        summary_candidates = [
            p for p in (d / "summary_detailed.json", d / "summary_concise.json") if p.exists()
        ]
        if summary_candidates:
            newest = max(summary_candidates, key=lambda p: p.stat().st_mtime)
            loaded = self._read_cache(newest, SummaryResponse)
            if loaded is not None:
                summary = loaded.model_copy(update={"cached": True})

        flashcards = self._read_cache(d / "flashcards_latest.json", FlashcardsResponse)
        if flashcards is not None:
            flashcards = flashcards.model_copy(update={"cached": True})

        quiz = self._read_cache(d / "quiz_latest.json", QuizResponse)
        if quiz is not None:
            quiz = quiz.model_copy(update={"cached": True})

        return StudyBundleResponse(
            document_id=document_id,
            summary=summary,
            flashcards=flashcards,
            quiz=quiz,
        )

    # --- Summary -------------------------------------------------------------
    async def generate_summary(self, document_id: str, req: SummaryRequest) -> SummaryResponse:
        record = self._require_ready(document_id)
        cache_path = self._study_dir(document_id) / f"summary_{req.length}.json"

        if not req.force_refresh:
            cached = self._read_cache(cache_path, SummaryResponse)
            if cached is not None:
                return cached.model_copy(update={"cached": True})

        context = await self._build_context(document_id)
        depth_guidance = (
            "Keep the summary tight and scannable: 2-4 sections with 2-4 crisp bullet points each, "
            "4-6 essential key terms, and 3-4 core takeaways."
            if req.length == "concise"
            else "Provide a thorough study guide: 4-7 well-organized sections with clear explanatory "
            "bullet points, 6-12 key terms with crisp definitions, and 4-6 actionable takeaways."
        )

        system_instruction = (
            "You are StudyAI, an expert academic tutor creating structured study guides strictly "
            "from the provided source material. Include accurate Page/Slide source labels matching "
            "the bracketed markers in the source text. Do not invent facts outside the document."
        )
        prompt = (
            f'Create a {req.length} structured study summary for "{record.filename}".\n'
            f"{depth_guidance}\n\n"
            f"Document excerpts:\n\n{context}"
        )

        summary_content = await self.llm.generate_structured(
            system_instruction=system_instruction,
            prompt=prompt,
            response_schema=SummaryContent,
            temperature=0.25,
        )

        response = SummaryResponse(
            document_id=document_id,
            length=req.length,
            summary=summary_content,
            generated_at=utcnow(),
            cached=False,
        )
        await self._write_cache(cache_path, response)
        return response

    # --- Flashcards ----------------------------------------------------------
    async def generate_flashcards(self, document_id: str, req: FlashcardsRequest) -> FlashcardsResponse:
        record = self._require_ready(document_id)
        topic = _normalize_topic(req.topic)
        cache_path = self._study_dir(document_id) / "flashcards_latest.json"

        if not req.force_refresh:
            cached = self._read_cache(cache_path, FlashcardsResponse)
            if cached is not None and cached.topic == topic and len(cached.cards) == req.count:
                return cached.model_copy(update={"cached": True})

        context = await self._build_context(document_id, topic=topic)
        topic_line = f'Focus specifically on the topic: "{topic}".\n' if topic else ""

        system_instruction = (
            "You are StudyAI, an expert study coach designing high-retention active-recall flashcards "
            "strictly from the provided document. Each card must test one atomic concept with a clear "
            "question or term on the front, a concise accurate answer on the back, an optional subtle "
            "hint, a difficulty rating (easy, medium, or hard), and the exact Page/Slide source_label."
        )
        prompt = (
            f'Generate exactly {req.count} active-recall flashcards from "{record.filename}".\n'
            f"{topic_line}"
            "Cover a diverse spread of important concepts, definitions, mechanisms, and relationships.\n\n"
            f"Document excerpts:\n\n{context}"
        )

        payload = await self.llm.generate_structured(
            system_instruction=system_instruction,
            prompt=prompt,
            response_schema=FlashcardsPayload,
            temperature=0.4,
        )

        cards = [
            Flashcard(id=uuid.uuid4().hex[:12], **draft.model_dump())
            for draft in payload.cards[: req.count]
        ]

        response = FlashcardsResponse(
            document_id=document_id,
            topic=topic,
            cards=cards,
            generated_at=utcnow(),
            cached=False,
        )
        await self._write_cache(cache_path, response)
        return response

    # --- Quiz ----------------------------------------------------------------
    async def generate_quiz(self, document_id: str, req: QuizRequest) -> QuizResponse:
        record = self._require_ready(document_id)
        topic = _normalize_topic(req.topic)
        cache_path = self._study_dir(document_id) / "quiz_latest.json"

        if not req.force_refresh:
            cached = self._read_cache(cache_path, QuizResponse)
            if (
                cached is not None
                and cached.topic == topic
                and cached.difficulty == req.difficulty
                and len(cached.questions) == req.count
            ):
                return cached.model_copy(update={"cached": True})

        context = await self._build_context(document_id, topic=topic)
        topic_line = f'Focus specifically on the topic: "{topic}".\n' if topic else ""
        difficulty_line = (
            "Mix easy, medium, and hard questions for balanced exam prep."
            if req.difficulty == "mixed"
            else f"Target {req.difficulty} difficulty for all questions."
        )

        system_instruction = (
            "You are StudyAI, an expert educator writing rigorous multiple-choice exam questions "
            "strictly grounded in the provided document. Every question must have exactly 4 plausible, "
            "distinct options, one unambiguous correct_index (0-3), a helpful explanation of why the "
            "correct answer is right, the exact Page/Slide source_label, and a difficulty level."
        )
        prompt = (
            f'Generate exactly {req.count} multiple-choice quiz questions from "{record.filename}".\n'
            f"{topic_line}{difficulty_line}\n"
            "Avoid trivial word-matching or 'All of the above' options; test real comprehension.\n\n"
            f"Document excerpts:\n\n{context}"
        )

        payload = await self.llm.generate_structured(
            system_instruction=system_instruction,
            prompt=prompt,
            response_schema=QuizPayload,
            temperature=0.35,
        )

        questions = [
            QuizQuestion(id=uuid.uuid4().hex[:12], **draft.model_dump())
            for draft in payload.questions[: req.count]
        ]

        response = QuizResponse(
            document_id=document_id,
            difficulty=req.difficulty,
            topic=topic,
            questions=questions,
            generated_at=utcnow(),
            cached=False,
        )
        await self._write_cache(cache_path, response)
        return response
