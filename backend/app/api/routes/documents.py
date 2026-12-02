"""Document endpoints: upload, status polling, listing, deletion, semantic search."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Request, UploadFile, status

from app.api.deps import get_app_settings, get_ingestion, get_repository, get_vector_store
from app.core.config import Settings
from app.core.exceptions import DocumentNotReadyError, FileTooLargeError, UnsupportedFileError
from app.schemas.document import (
    DocumentListResponse,
    DocumentRecord,
    DocumentStatus,
    DocumentUploadResponse,
    SearchHit,
    SearchRequest,
    SearchResponse,
)
from app.services.document_repository import DocumentRepository, utcnow
from app.services.ingestion import IngestionService
from app.services.vector_store import FaissVectorStore
from app.utils.files import detect_file_type, safe_filename, stream_upload_to_disk

router = APIRouter(prefix="/documents", tags=["documents"])


@router.post(
    "",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=DocumentUploadResponse,
    summary="Upload a PDF/PPTX and start asynchronous processing",
)
async def upload_document(
    request: Request,
    background: BackgroundTasks,
    file: UploadFile = File(..., description=".pdf or .pptx file"),
    settings: Settings = Depends(get_app_settings),
    repo: DocumentRepository = Depends(get_repository),
    ingestion: IngestionService = Depends(get_ingestion),
) -> DocumentUploadResponse:
    if not file.filename:
        raise UnsupportedFileError("Missing filename.")

    # Fail fast on obviously oversized requests before reading the body.
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > settings.max_upload_bytes + 1_000_000:
        raise FileTooLargeError(f"File exceeds the {settings.max_upload_mb} MB limit.")

    file_type = detect_file_type(file.filename)
    document_id = uuid.uuid4().hex
    dest = repo.dir_for(document_id) / f"source.{file_type.value}"

    size = await stream_upload_to_disk(file, dest, file_type, settings.max_upload_bytes)

    now = utcnow()
    record = await repo.create(
        DocumentRecord(
            id=document_id,
            filename=safe_filename(file.filename),
            file_type=file_type,
            size_bytes=size,
            created_at=now,
            updated_at=now,
        )
    )

    # Heavy work runs after the response is sent; client polls the status URL.
    background.add_task(ingestion.process, document_id, dest)

    return DocumentUploadResponse(document=record, status_url=f"/api/v1/documents/{document_id}")


@router.get("", response_model=DocumentListResponse, summary="List all documents")
async def list_documents(repo: DocumentRepository = Depends(get_repository)) -> DocumentListResponse:
    return DocumentListResponse(documents=repo.list())


@router.get("/{document_id}", response_model=DocumentRecord, summary="Get document + processing status")
async def get_document(document_id: str, repo: DocumentRepository = Depends(get_repository)) -> DocumentRecord:
    return repo.get(document_id)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a document")
async def delete_document(
    document_id: str,
    repo: DocumentRepository = Depends(get_repository),
    store: FaissVectorStore = Depends(get_vector_store),
) -> None:
    store.delete(document_id)
    await repo.delete(document_id)


@router.post(
    "/{document_id}/search",
    response_model=SearchResponse,
    summary="Semantic search over a processed document (retrieval step of RAG)",
)
async def search_document(
    document_id: str,
    body: SearchRequest,
    repo: DocumentRepository = Depends(get_repository),
    store: FaissVectorStore = Depends(get_vector_store),
    ingestion: IngestionService = Depends(get_ingestion),
) -> SearchResponse:
    record = repo.get(document_id)
    if record.status != DocumentStatus.READY:
        raise DocumentNotReadyError(f"Document is not ready yet (status: {record.status.value}).")

    query_vec = await ingestion.embedder.embed_query(body.query)
    results = store.search(document_id, query_vec, body.top_k)
    return SearchResponse(
        document_id=document_id,
        query=body.query,
        hits=[
            SearchHit(
                chunk_id=r.chunk.id,
                text=r.chunk.text,
                score=round(r.score, 4),
                page=r.chunk.page,
                source_label=r.chunk.source_label,
            )
            for r in results
        ],
    )
