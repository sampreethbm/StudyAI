"""Embedding providers.

`Embedder` is a tiny protocol so the pipeline doesn't care whether vectors come
from Gemini, OpenAI, or a deterministic fake used in tests.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
from typing import Protocol

import numpy as np
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_random_exponential,
)

from app.core.exceptions import LLMError

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[int, int], Awaitable[None]]  # (done, total)


class Embedder(Protocol):
    dimensions: int

    async def embed_documents(
        self, texts: Sequence[str], on_progress: ProgressCallback | None = None
    ) -> np.ndarray: ...

    async def embed_query(self, text: str) -> np.ndarray: ...


def normalize(vectors: np.ndarray) -> np.ndarray:
    """L2-normalise rows so inner product == cosine similarity."""
    vectors = np.asarray(vectors, dtype="float32")
    norms = np.linalg.norm(vectors, axis=-1, keepdims=True)
    return vectors / np.clip(norms, 1e-12, None)


def _is_retryable(exc: BaseException) -> bool:
    """Retry on rate limits (429) and transient server errors (5xx)."""
    from google.genai import errors as genai_errors

    if isinstance(exc, genai_errors.APIError):
        return exc.code in (408, 429, 500, 502, 503, 504)
    return isinstance(exc, (asyncio.TimeoutError, ConnectionError))


class GeminiEmbedder:
    """Async Gemini embeddings with batching, bounded concurrency and backoff."""

    def __init__(
        self,
        api_key: str,
        model: str,
        dimensions: int,
        batch_size: int = 50,
        max_concurrency: int = 2,
        max_attempts: int = 6,
    ) -> None:
        if not api_key:
            raise LLMError("GEMINI_API_KEY is not configured on the server.", status_code=500)
        from google import genai

        self._client = genai.Client(api_key=api_key)
        self.model = model
        self.dimensions = dimensions
        self.batch_size = batch_size
        self._semaphore = asyncio.Semaphore(max_concurrency)
        self._max_attempts = max_attempts

    async def _embed_batch(self, texts: list[str], task_type: str) -> list[list[float]]:
        from google.genai import types

        async with self._semaphore:
            async for attempt in AsyncRetrying(
                retry=retry_if_exception(_is_retryable),
                wait=wait_random_exponential(multiplier=1, min=2, max=60),
                stop=stop_after_attempt(self._max_attempts),
                reraise=True,
            ):
                with attempt:
                    if attempt.retry_state.attempt_number > 1:
                        logger.warning(
                            "Retrying embedding batch (attempt %s)", attempt.retry_state.attempt_number
                        )
                    resp = await self._client.aio.models.embed_content(
                        model=self.model,
                        contents=texts,
                        config=types.EmbedContentConfig(
                            task_type=task_type,
                            output_dimensionality=self.dimensions,
                        ),
                    )
                    return [e.values for e in resp.embeddings]
        raise AssertionError("unreachable")  # pragma: no cover

    async def embed_documents(
        self, texts: Sequence[str], on_progress: ProgressCallback | None = None
    ) -> np.ndarray:
        batches = [list(texts[i : i + self.batch_size]) for i in range(0, len(texts), self.batch_size)]
        results: list[list[list[float]] | None] = [None] * len(batches)
        done = 0
        lock = asyncio.Lock()

        async def run(i: int, batch: list[str]) -> None:
            nonlocal done
            results[i] = await self._embed_batch(batch, "RETRIEVAL_DOCUMENT")
            async with lock:
                done += len(batch)
                if on_progress:
                    await on_progress(done, len(texts))

        try:
            await asyncio.gather(*(run(i, b) for i, b in enumerate(batches)))
        except Exception as exc:
            raise LLMError(f"Embedding request failed: {exc}") from exc

        flat = [vec for batch in results for vec in (batch or [])]
        return normalize(np.array(flat, dtype="float32"))

    async def embed_query(self, text: str) -> np.ndarray:
        try:
            vecs = await self._embed_batch([text], "RETRIEVAL_QUERY")
        except Exception as exc:
            raise LLMError(f"Embedding request failed: {exc}") from exc
        return normalize(np.array(vecs, dtype="float32"))[0]
