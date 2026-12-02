"""Phase 3 RAG service: retrieval + grounded streaming chat + per-document history."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass

from pydantic import TypeAdapter

from app.core.config import Settings
from app.core.exceptions import DocumentNotReadyError, StudyAIError
from app.schemas.chat import ChatMessage, ChatRequest, ChatResponse, Citation
from app.schemas.document import DocumentRecord, DocumentStatus
from app.services.document_repository import DocumentRepository, utcnow
from app.services.ingestion import IngestionService
from app.services.llm import LLMClient
from app.services.vector_store import FaissVectorStore, ScoredChunk

logger = logging.getLogger(__name__)

_HISTORY_ADAPTER = TypeAdapter(list[ChatMessage])
_MAX_EXCERPT_CHARS = 380
_MAX_PERSISTED_HISTORY = 60
_MAX_PROMPT_HISTORY_TURNS = 10


def _sse_event(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _trim_excerpt(text: str, limit: int = _MAX_EXCERPT_CHARS) -> str:
    clean = " ".join(text.split())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip() + "…"


@dataclass(slots=True)
class PreparedChatTurn:
    document: DocumentRecord
    question: str
    citations: list[Citation]
    system_instruction: str
    messages: list[dict[str, str]]


class RagService:
    CHAT_FILE = "chat.json"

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

    # --- History persistence -------------------------------------------------
    def get_history(self, document_id: str) -> list[ChatMessage]:
        self.repo.get(document_id)  # raises 404 if missing
        path = self.repo.dir_for(document_id) / self.CHAT_FILE
        if not path.exists():
            return []
        try:
            return _HISTORY_ADAPTER.validate_json(path.read_text(encoding="utf-8"))
        except Exception as exc:
            logger.warning("Could not parse chat history for %s: %s", document_id, exc)
            return []

    async def clear_history(self, document_id: str) -> None:
        self.repo.get(document_id)
        async with self._lock:
            (self.repo.dir_for(document_id) / self.CHAT_FILE).unlink(missing_ok=True)

    async def _append_turn(
        self, document_id: str, question: str, answer: str, citations: list[Citation]
    ) -> ChatMessage:
        now = utcnow()
        user_msg = ChatMessage(
            id=uuid.uuid4().hex,
            role="user",
            content=question,
            citations=[],
            created_at=now,
        )
        assistant_msg = ChatMessage(
            id=uuid.uuid4().hex,
            role="assistant",
            content=answer,
            citations=citations,
            created_at=utcnow(),
        )
        async with self._lock:
            existing = self.get_history(document_id)
            combined = (existing + [user_msg, assistant_msg])[-_MAX_PERSISTED_HISTORY:]
            d = self.repo.dir_for(document_id)
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / f"{self.CHAT_FILE}.tmp"
            payload = [m.model_dump(mode="json") for m in combined]
            tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(d / self.CHAT_FILE)
        return assistant_msg

    # --- Retrieval + prompt assembly -----------------------------------------
    async def prepare_turn(self, document_id: str, req: ChatRequest) -> PreparedChatTurn:
        record = self.repo.get(document_id)
        if record.status != DocumentStatus.READY:
            raise DocumentNotReadyError(f"Document is not ready yet (status: {record.status.value}).")

        # Validate LLM availability upfront before starting an SSE stream.
        _ = self.llm

        question = req.message.strip()
        query_vec = await self.ingestion.embedder.embed_query(question)
        hits: list[ScoredChunk] = self.store.search(document_id, query_vec, req.top_k)

        citations = [
            Citation(
                index=idx,
                chunk_id=hit.chunk.id,
                page=hit.chunk.page,
                source_label=hit.chunk.source_label,
                excerpt=_trim_excerpt(hit.chunk.text),
                score=round(hit.score, 4),
            )
            for idx, hit in enumerate(hits, start=1)
        ]

        context_blocks = "\n\n".join(
            f"[{idx}] ({hit.chunk.source_label})\n{hit.chunk.text}"
            for idx, hit in enumerate(hits, start=1)
        )

        system_instruction = (
            f"You are StudyAI, an accurate, encouraging study tutor helping a student understand "
            f'"{record.filename}".\n\n'
            "Rules:\n"
            "1. Base your answer strictly on the numbered source excerpts provided with the student's question.\n"
            "2. Cite supporting excerpts inline using square-bracket markers like [1] or [1][2] right after the "
            "supported claim.\n"
            "3. If the excerpts do not contain enough information to answer, say so clearly and suggest what "
            "part of the document might be missing — never fabricate facts.\n"
            "4. Write clear, well-structured Markdown (short paragraphs, bullet lists, bold key terms) "
            "optimized for studying."
        )

        if req.history is not None:
            prior = [{"role": m.role, "content": m.content} for m in req.history[-_MAX_PROMPT_HISTORY_TURNS:]]
        else:
            persisted = self.get_history(document_id)[-_MAX_PROMPT_HISTORY_TURNS:]
            prior = [{"role": m.role, "content": m.content} for m in persisted]

        grounded_prompt = (
            f"Source excerpts from {record.filename}:\n\n"
            f"{context_blocks or '(No matching excerpts found.)'}\n\n"
            f"Student question: {question}"
        )
        messages = [*prior, {"role": "user", "content": grounded_prompt}]

        return PreparedChatTurn(
            document=record,
            question=question,
            citations=citations,
            system_instruction=system_instruction,
            messages=messages,
        )

    # --- Execution -----------------------------------------------------------
    async def chat(self, document_id: str, req: ChatRequest) -> ChatResponse:
        turn = await self.prepare_turn(document_id, req)
        answer = await self.llm.generate_text(
            system_instruction=turn.system_instruction,
            messages=turn.messages,
        )
        if not answer:
            answer = "I could not generate an answer from the retrieved excerpts."
        saved = await self._append_turn(document_id, turn.question, answer, turn.citations)
        return ChatResponse(document_id=document_id, message=saved)

    async def stream_events(self, document_id: str, turn: PreparedChatTurn) -> AsyncIterator[str]:
        """Yield SSE frames: `citations` -> `delta`* -> `done` (or `error`)."""
        yield _sse_event(
            "citations",
            {"citations": [c.model_dump(mode="json") for c in turn.citations]},
        )

        parts: list[str] = []
        try:
            async for delta in self.llm.stream_chat(
                system_instruction=turn.system_instruction,
                messages=turn.messages,
            ):
                parts.append(delta)
                yield _sse_event("delta", {"text": delta})

            answer = "".join(parts).strip() or "I could not generate an answer from the retrieved excerpts."
            saved = await self._append_turn(document_id, turn.question, answer, turn.citations)
            yield _sse_event("done", {"message": saved.model_dump(mode="json")})
        except StudyAIError as exc:
            logger.warning("Chat stream failed for %s: %s", document_id, exc.message)
            yield _sse_event("error", {"code": exc.code, "message": exc.message})
        except Exception as exc:
            logger.exception("Unexpected chat stream error for %s", document_id)
            yield _sse_event("error", {"code": "stream_error", "message": str(exc)})
