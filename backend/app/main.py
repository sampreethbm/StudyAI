"""StudyAI FastAPI application factory.

Run locally:  uvicorn app.main:app --reload --port 8000
API docs:     http://localhost:8000/docs
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from app import __version__
from app.api.routes import chat, documents, health, study
from app.core.config import Settings, get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.services.document_repository import DocumentRepository
from app.services.embeddings import Embedder, GeminiEmbedder
from app.services.ingestion import IngestionService
from app.services.llm import GeminiLLMClient, LLMClient
from app.services.rag import RagService
from app.services.study import StudyService
from app.services.vector_store import FaissVectorStore

logger = logging.getLogger(__name__)

API_PREFIX = "/api/v1"


class _SSESafeGZipMiddleware:
    """Apply GZip compression to normal responses while bypassing SSE stream routes."""

    def __init__(self, app: ASGIApp, minimum_size: int = 1024) -> None:
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path", "").endswith("/stream"):
            await self.app(scope, receive, send)
            return
        await self.gzip(scope, receive, send)


def create_app(
    settings: Settings | None = None,
    embedder_factory=None,
    llm_factory=None,
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    def default_embedder() -> Embedder:
        return GeminiEmbedder(
            api_key=settings.gemini_api_key,
            model=settings.gemini_embedding_model,
            dimensions=settings.embedding_dimensions,
            batch_size=settings.embed_batch_size,
            max_concurrency=settings.embed_max_concurrency,
        )

    def default_llm() -> LLMClient:
        return GeminiLLMClient(
            api_key=settings.gemini_api_key,
            model=settings.gemini_chat_model,
        )

    resolved_llm_factory = llm_factory or default_llm

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repository = DocumentRepository(settings.documents_dir)
        repository.load_from_disk()
        vector_store = FaissVectorStore(settings.documents_dir)
        ingestion = IngestionService(
            settings, repository, vector_store, embedder_factory or default_embedder
        )
        rag = RagService(settings, repository, vector_store, ingestion, resolved_llm_factory)
        study_service = StudyService(
            settings, repository, vector_store, ingestion, resolved_llm_factory
        )

        app.state.settings = settings
        app.state.repository = repository
        app.state.vector_store = vector_store
        app.state.ingestion = ingestion
        app.state.rag = rag
        app.state.study = study_service

        if not settings.gemini_api_key:
            logger.warning("GEMINI_API_KEY is not set - AI features will fail until configured.")
        logger.info("%s v%s started (%s)", settings.app_name, __version__, settings.environment)
        yield

    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        lifespan=lifespan,
        docs_url="/docs",
        openapi_url="/openapi.json",
    )

    # CORS: the browser uploads and streams directly to this API.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
        max_age=600,
    )
    app.add_middleware(_SSESafeGZipMiddleware, minimum_size=1024)

    register_exception_handlers(app)
    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(documents.router, prefix=API_PREFIX)
    app.include_router(chat.router, prefix=API_PREFIX)
    app.include_router(study.router, prefix=API_PREFIX)

    @app.get("/", include_in_schema=False)
    async def root() -> dict:
        return {"name": settings.app_name, "docs": "/docs", "health": f"{API_PREFIX}/health"}

    return app


app = create_app()
