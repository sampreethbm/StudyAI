"""Document metadata / job-state repository.

State lives in memory for fast status polling and is mirrored to
`data/documents/<id>/meta.json` so it survives restarts (given a persistent disk).
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.core.exceptions import DocumentNotFoundError
from app.schemas.document import DocumentRecord, DocumentStatus
from app.services.vector_store import remove_tree

logger = logging.getLogger(__name__)


def utcnow() -> datetime:
    return datetime.now(UTC)


class DocumentRepository:
    META_FILE = "meta.json"

    def __init__(self, root: Path) -> None:
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)
        self._records: dict[str, DocumentRecord] = {}
        self._lock = asyncio.Lock()

    def dir_for(self, document_id: str) -> Path:
        return self.root / document_id

    # --- Lifecycle -----------------------------------------------------------
    def load_from_disk(self) -> None:
        """Load persisted records; jobs interrupted by a restart are marked failed."""
        for meta in self.root.glob(f"*/{self.META_FILE}"):
            try:
                record = DocumentRecord.model_validate_json(meta.read_text(encoding="utf-8"))
            except Exception as exc:
                logger.warning("Skipping unreadable metadata %s: %s", meta, exc)
                continue
            if not record.status.is_terminal:
                record.status = DocumentStatus.FAILED
                record.error = "Processing was interrupted by a server restart. Please re-upload."
                record.stage_message = "Interrupted"
                self._persist(record)
            self._records[record.id] = record
        logger.info("Loaded %d document record(s) from disk", len(self._records))

    # --- CRUD ----------------------------------------------------------------
    async def create(self, record: DocumentRecord) -> DocumentRecord:
        async with self._lock:
            self._records[record.id] = record
            self._persist(record)
        return record

    def get(self, document_id: str) -> DocumentRecord:
        record = self._records.get(document_id)
        if record is None:
            raise DocumentNotFoundError(f"Document '{document_id}' not found.")
        return record

    def list(self) -> list[DocumentRecord]:
        return sorted(self._records.values(), key=lambda r: r.created_at, reverse=True)

    async def update(self, document_id: str, **changes: Any) -> DocumentRecord:
        async with self._lock:
            current = self.get(document_id)
            updated = current.model_copy(update={**changes, "updated_at": utcnow()})
            self._records[document_id] = updated
            self._persist(updated)
            return updated

    async def delete(self, document_id: str) -> None:
        async with self._lock:
            self.get(document_id)
            self._records.pop(document_id, None)
        remove_tree(self.dir_for(document_id))

    # --- Internals -----------------------------------------------------------
    def _persist(self, record: DocumentRecord) -> None:
        d = self.dir_for(record.id)
        d.mkdir(parents=True, exist_ok=True)
        tmp = d / f"{self.META_FILE}.tmp"
        tmp.write_text(json.dumps(record.model_dump(mode="json"), indent=2), encoding="utf-8")
        tmp.replace(d / self.META_FILE)
