from fastapi import APIRouter, Depends

from app import __version__
from app.api.deps import get_app_settings
from app.core.config import Settings

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(settings: Settings = Depends(get_app_settings)) -> dict:
    """Liveness probe (used by Render's health check)."""
    return {
        "status": "ok",
        "version": __version__,
        "environment": settings.environment,
        "llm_configured": bool(settings.gemini_api_key),
    }
