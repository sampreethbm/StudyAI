"""RAG chat endpoints: streaming SSE answers, JSON chat, and chat history."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from fastapi.responses import StreamingResponse

from app.api.deps import get_rag_service
from app.schemas.chat import ChatHistoryResponse, ChatRequest, ChatResponse
from app.services.rag import RagService

router = APIRouter(prefix="/documents/{document_id}/chat", tags=["chat"])


@router.get("", response_model=ChatHistoryResponse, summary="Get saved chat history for a document")
async def get_chat_history(
    document_id: str,
    rag: RagService = Depends(get_rag_service),
) -> ChatHistoryResponse:
    return ChatHistoryResponse(document_id=document_id, messages=rag.get_history(document_id))


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, summary="Clear chat history for a document")
async def clear_chat_history(
    document_id: str,
    rag: RagService = Depends(get_rag_service),
) -> None:
    await rag.clear_history(document_id)


@router.post("", response_model=ChatResponse, summary="Ask a grounded question (non-streaming JSON)")
async def chat_once(
    document_id: str,
    body: ChatRequest,
    rag: RagService = Depends(get_rag_service),
) -> ChatResponse:
    return await rag.chat(document_id, body)


@router.post(
    "/stream",
    summary="Ask a grounded question with Server-Sent Events streaming + citations",
    responses={
        200: {
            "content": {"text/event-stream": {}},
            "description": "SSE stream emitting `citations`, `delta`, `done`, or `error` events.",
        }
    },
)
async def chat_stream(
    document_id: str,
    body: ChatRequest,
    rag: RagService = Depends(get_rag_service),
) -> StreamingResponse:
    # Run validation + vector retrieval before opening the stream so 404/409/500
    # return standard JSON error status codes.
    turn = await rag.prepare_turn(document_id, body)
    return StreamingResponse(
        rag.stream_events(document_id, turn),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
