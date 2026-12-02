"""Lightweight, disk-persisted FAISS vector store (one index per document).

Layout on disk:
    data/documents/<id>/index.faiss   - FAISS IndexFlatIP over normalised vectors
    data/documents/<id>/chunks.jsonl  - chunk text + metadata, row-aligned with the index

Per-document indexes keep deletes trivial and make "chat with this document"
queries exact. For multi-document search at scale, swap this class for
Qdrant/Chroma behind the same interface.
"""

from __future__ import annotations

import json
import shutil
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path

import faiss
import numpy as np

from app.services.chunking import Chunk


@dataclass(slots=True)
class ScoredChunk:
    chunk: Chunk
    score: float


class _LoadedIndex:
    def __init__(self, index: faiss.Index, chunks: list[Chunk]):
        self.index = index
        self.chunks = chunks


class FaissVectorStore:
    INDEX_FILE = "index.faiss"
    CHUNKS_FILE = "chunks.jsonl"

    def __init__(self, root: Path, cache_size: int = 16) -> None:
        self.root = root
        self._cache: OrderedDict[str, _LoadedIndex] = OrderedDict()
        self._cache_size = cache_size
        self._lock = threading.RLock()

    def _dir(self, document_id: str) -> Path:
        return self.root / document_id

    # --- Write ---------------------------------------------------------------
    def save(self, document_id: str, chunks: list[Chunk], embeddings: np.ndarray) -> None:
        if len(chunks) != len(embeddings):
            raise ValueError("chunks and embeddings must have the same length")
        vectors = np.ascontiguousarray(embeddings, dtype="float32")
        index = faiss.IndexFlatIP(vectors.shape[1])
        index.add(vectors)

        d = self._dir(document_id)
        d.mkdir(parents=True, exist_ok=True)
        # Write to temp files then rename -> readers never see half-written data.
        tmp_index, tmp_chunks = d / f"{self.INDEX_FILE}.tmp", d / f"{self.CHUNKS_FILE}.tmp"
        faiss.write_index(index, str(tmp_index))
        with tmp_chunks.open("w", encoding="utf-8") as fh:
            for c in chunks:
                fh.write(json.dumps(c.to_dict(), ensure_ascii=False) + "\n")
        tmp_index.replace(d / self.INDEX_FILE)
        tmp_chunks.replace(d / self.CHUNKS_FILE)

        with self._lock:
            self._remember(document_id, _LoadedIndex(index, chunks))

    def delete(self, document_id: str) -> None:
        with self._lock:
            self._cache.pop(document_id, None)
        for name in (self.INDEX_FILE, self.CHUNKS_FILE):
            (self._dir(document_id) / name).unlink(missing_ok=True)

    # --- Read ----------------------------------------------------------------
    def exists(self, document_id: str) -> bool:
        return (self._dir(document_id) / self.INDEX_FILE).exists()

    def get_chunks(self, document_id: str) -> list[Chunk]:
        return self._load(document_id).chunks

    def search(self, document_id: str, query_vector: np.ndarray, top_k: int = 5) -> list[ScoredChunk]:
        loaded = self._load(document_id)
        if loaded.index.ntotal == 0:
            return []
        q = np.ascontiguousarray(query_vector.reshape(1, -1), dtype="float32")
        scores, ids = loaded.index.search(q, min(top_k, loaded.index.ntotal))
        return [
            ScoredChunk(chunk=loaded.chunks[i], score=float(s))
            for s, i in zip(scores[0], ids[0], strict=True)
            if i != -1
        ]

    # --- Internals -----------------------------------------------------------
    def _load(self, document_id: str) -> _LoadedIndex:
        with self._lock:
            if document_id in self._cache:
                self._cache.move_to_end(document_id)
                return self._cache[document_id]
            d = self._dir(document_id)
            index_path, chunks_path = d / self.INDEX_FILE, d / self.CHUNKS_FILE
            if not index_path.exists():
                raise FileNotFoundError(f"No index for document {document_id}")
            index = faiss.read_index(str(index_path))
            with chunks_path.open(encoding="utf-8") as fh:
                chunks = [Chunk.from_dict(json.loads(line)) for line in fh if line.strip()]
            loaded = _LoadedIndex(index, chunks)
            self._remember(document_id, loaded)
            return loaded

    def _remember(self, document_id: str, loaded: _LoadedIndex) -> None:
        self._cache[document_id] = loaded
        self._cache.move_to_end(document_id)
        while len(self._cache) > self._cache_size:
            self._cache.popitem(last=False)


def remove_tree(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)
