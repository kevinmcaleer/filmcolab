"""
What's new: the release notes behind the card shown after an update.
"""
from fastapi import APIRouter

from app.services.release_notes import release_notes_payload
from config.settings import settings

router = APIRouter(tags=["whats-new"])


@router.get("/whats-new")
async def whats_new():
    """Every release note, newest first, and the build that is running."""
    return {"version": settings.BUILD_VERSION, "notes": release_notes_payload()}
