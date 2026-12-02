"""Ingestion pipeline: parse -> chunk -> embed -> index, with live progress."""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path

from app.core.config import Settings
from app.core.exceptions import StudyAIError
from app.schemas.document import DocumentStatus
from app.services.chunking import chunk_document
from app.services.document_repository import DocumentRepository
from app.services.embeddings import Embedder
from app.services.parsing import parse_document
from app.services.vector_store import FaissVectorStore

logger = logging.getLogger(__name__)

# Progress budget per stage (sums to 100). Embedding dominates wall-clock time.
_PARSE_END, _CHUNK_END, _EMBED_END = 20, 30, 95


class IngestionService:
    def __init__(
        self,
        settings: Settings,
        repository: DocumentRepository,
        vector_store: FaissVectorStore,
        embedder_factory,  # () -> Embedder ; lazy so the API boots without a key
    ) -> None:
        self.settings = settings
        self.repo = repository
        self.store = vector_store
        self._embedder_factory = embedder_factory
        self._embedder: Embedder | None = None
        # Bound how many heavy jobs run at once (CPU parsing + API quota).
        self._slots = asyncio.Semaphore(settings.max_concurrent_ingestions)

    @property
    def embedder(self) -> Embedder:
        if self._embedder is None:
            self._embedder = self._embedder_factory()
        return self._embedder

    async def process(self, document_id: str, file_path: Path) -> None:
        """Entry point for the background task. Never raises — failures go to the record."""
        async with self._slots:
            started = time.perf_counter()
            try:
                await self._run(document_id, file_path)
                logger.info("Ingested %s in %.1fs", document_id, time.perf_counter() - started)
            except StudyAIError as exc:
                logger.warning("Ingestion failed for %s: %s", document_id, exc.message)
                await self._fail(document_id, exc.message)
            except Exception as exc:
                logger.exception("Unexpected ingestion error for %s", document_id)
                await self._fail(document_id, f"Unexpected error: {exc}")

    async def _run(self, document_id: str, file_path: Path) -> None:
        record = self.repo.get(document_id)

        # 1) Parse (CPU-bound, sync libs) -> worker thread keeps the event loop free.
        await self.repo.update(
            document_id, status=DocumentStatus.PARSING, progress=5, stage_message="Extracting text"
        )
        parsed = await asyncio.to_thread(parse_document, file_path, record.file_type)
        await self.repo.update(
            document_id,
            progress=_PARSE_END,
            page_count=parsed.page_count,
            char_count=parsed.char_count,
            warnings=parsed.warnings,
            stage_message=f"Extracted text from {parsed.page_count} {parsed.unit_name}",
        )

        # 2) Chunk.
        await self.repo.update(document_id, status=DocumentStatus.CHUNKING, stage_message="Splitting into chunks")
        chunks = await asyncio.to_thread(
            chunk_document,
            parsed,
            document_id,
            chunk_size=self.settings.chunk_size,
            chunk_overlap=self.settings.chunk_overlap,
        )
        if not chunks:
            raise StudyAIError("Document produced no usable text chunks.", code="no_chunks")
        await self.repo.update(
            document_id, progress=_CHUNK_END, chunk_count=len(chunks), stage_message=f"Created {len(chunks)} chunks"
        )

        # 3) Embed with incremental progress updates.
        await self.repo.update(
            document_id, status=DocumentStatus.EMBEDDING, stage_message=f"Embedding 0/{len(chunks)} chunks"
        )

        async def on_progress(done: int, total: int) -> None:
            pct = _CHUNK_END + int((_EMBED_END - _CHUNK_END) * done / total)
            await self.repo.update(document_id, progress=pct, stage_message=f"Embedding {done}/{total} chunks")

        vectors = await self.embedder.embed_documents([c.text for c in chunks], on_progress=on_progress)

        # 4) Persist index.
        await self.repo.update(document_id, stage_message="Saving search index")
        await asyncio.to_thread(self.store.save, document_id, chunks, vectors)

        await self.repo.update(
            document_id, status=DocumentStatus.READY, progress=100, stage_message="Ready", error=None
        )

    async def _fail(self, document_id: str, message: str) -> None:
        try:
            await self.repo.update(
                document_id, status=DocumentStatus.FAILED, error=message, stage_message="Failed"
            )
        except Exception:  # record may have been deleted mid-processing
            logger.debug("Could not mark %s as failed", document_id)
