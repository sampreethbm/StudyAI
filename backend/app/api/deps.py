"""FastAPI dependencies: resolve shared services stored on `app.state`."""

from fastapi import Request

from app.core.config import Settings
from app.services.document_repository import DocumentRepository
from app.services.ingestion import IngestionService
from app.services.rag import RagService
from app.services.study import StudyService
from app.services.vector_store import FaissVectorStore


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_repository(request: Request) -> DocumentRepository:
    return request.app.state.repository


def get_vector_store(request: Request) -> FaissVectorStore:
    return request.app.state.vector_store


def get_ingestion(request: Request) -> IngestionService:
    return request.app.state.ingestion


def get_rag_service(request: Request) -> RagService:
    return request.app.state.rag


def get_study_service(request: Request) -> StudyService:
    return request.app.state.study
