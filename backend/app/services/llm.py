"""LLM providers for chat streaming and structured JSON generation.

`LLMClient` is a small protocol (mirroring `Embedder`) so services stay decoupled
from the Gemini SDK and tests can plug in a deterministic offline fake.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from typing import Protocol, TypeVar

from pydantic import BaseModel
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_random_exponential,
)

from app.core.exceptions import LLMError
from app.services.embeddings import _is_retryable

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)


class LLMClient(Protocol):
    def stream_chat(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> AsyncIterator[str]: ...

    async def generate_text(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> str: ...

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[T],
        temperature: float = 0.3,
    ) -> T: ...


class GeminiLLMClient:
    """Async Gemini client supporting streaming chat and typed JSON output."""

    def __init__(
        self,
        api_key: str,
        model: str,
        max_attempts: int = 4,
    ) -> None:
        if not api_key:
            raise LLMError("GEMINI_API_KEY is not configured on the server.", status_code=500)
        from google import genai

        self._client = genai.Client(api_key=api_key)
        self.model = model
        self._max_attempts = max_attempts

    @staticmethod
    def _to_contents(messages: Sequence[dict[str, str]]) -> list:
        from google.genai import types

        contents = []
        for msg in messages:
            role = "model" if msg["role"] == "assistant" else "user"
            contents.append(
                types.Content(
                    role=role,
                    parts=[types.Part.from_text(text=msg["content"])],
                )
            )
        return contents

    async def stream_chat(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> AsyncIterator[str]:
        from google.genai import types

        contents = self._to_contents(messages)
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
        )

        # Acquire stream with retry for transient 429/5xx errors before tokens start flowing.
        try:
            stream = None
            async for attempt in AsyncRetrying(
                retry=retry_if_exception(_is_retryable),
                wait=wait_random_exponential(multiplier=1, min=1, max=20),
                stop=stop_after_attempt(self._max_attempts),
                reraise=True,
            ):
                with attempt:
                    if attempt.retry_state.attempt_number > 1:
                        logger.warning(
                            "Retrying chat stream (attempt %s)", attempt.retry_state.attempt_number
                        )
                    stream = await self._client.aio.models.generate_content_stream(
                        model=self.model,
                        contents=contents,
                        config=config,
                    )
            assert stream is not None
            async for chunk in stream:
                text = getattr(chunk, "text", None)
                if text:
                    yield text
        except LLMError:
            raise
        except Exception as exc:
            raise LLMError(f"Chat generation failed: {exc}") from exc

    async def generate_text(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> str:
        from google.genai import types

        contents = self._to_contents(messages)
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
        )

        try:
            async for attempt in AsyncRetrying(
                retry=retry_if_exception(_is_retryable),
                wait=wait_random_exponential(multiplier=1, min=1, max=20),
                stop=stop_after_attempt(self._max_attempts),
                reraise=True,
            ):
                with attempt:
                    if attempt.retry_state.attempt_number > 1:
                        logger.warning(
                            "Retrying text generation (attempt %s)", attempt.retry_state.attempt_number
                        )
                    resp = await self._client.aio.models.generate_content(
                        model=self.model,
                        contents=contents,
                        config=config,
                    )
                    return (resp.text or "").strip()
        except LLMError:
            raise
        except Exception as exc:
            raise LLMError(f"Text generation failed: {exc}") from exc
        raise AssertionError("unreachable")  # pragma: no cover

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[T],
        temperature: float = 0.3,
    ) -> T:
        from google.genai import types

        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type="application/json",
            response_schema=response_schema,
        )

        try:
            async for attempt in AsyncRetrying(
                retry=retry_if_exception(_is_retryable),
                wait=wait_random_exponential(multiplier=1, min=2, max=30),
                stop=stop_after_attempt(self._max_attempts),
                reraise=True,
            ):
                with attempt:
                    if attempt.retry_state.attempt_number > 1:
                        logger.warning(
                            "Retrying structured generation (attempt %s)",
                            attempt.retry_state.attempt_number,
                        )
                    resp = await self._client.aio.models.generate_content(
                        model=self.model,
                        contents=prompt,
                        config=config,
                    )
                    parsed = getattr(resp, "parsed", None)
                    if isinstance(parsed, response_schema):
                        return parsed
                    raw = (resp.text or "").strip()
                    if not raw:
                        raise LLMError("Model returned an empty structured response.")
                    return response_schema.model_validate_json(raw)
        except LLMError:
            raise
        except Exception as exc:
            raise LLMError(f"Structured generation failed: {exc}") from exc
        raise AssertionError("unreachable")  # pragma: no cover
