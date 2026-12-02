"""Domain exceptions + FastAPI handlers that map them to clean JSON errors."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

logger = logging.getLogger(__name__)


class StudyAIError(Exception):
    """Base class for expected, user-facing errors."""

    status_code: int = 400
    code: str = "bad_request"

    def __init__(self, message: str, *, status_code: int | None = None, code: str | None = None):
        super().__init__(message)
        self.message = message
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.code = code


class UnsupportedFileError(StudyAIError):
    status_code = 415
    code = "unsupported_file"


class FileTooLargeError(StudyAIError):
    status_code = 413
    code = "file_too_large"


class DocumentNotFoundError(StudyAIError):
    status_code = 404
    code = "document_not_found"


class DocumentNotReadyError(StudyAIError):
    status_code = 409
    code = "document_not_ready"


class ParsingError(StudyAIError):
    status_code = 422
    code = "parsing_failed"


class LLMError(StudyAIError):
    status_code = 502
    code = "llm_error"


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(StudyAIError)
    async def _studyai_error(_: Request, exc: StudyAIError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:  # pragma: no cover
        logger.exception("Unhandled error: %s", exc)
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "internal_error", "message": "Something went wrong."}},
        )
