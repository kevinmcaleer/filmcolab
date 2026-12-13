"""
Script rendering API: turns md2script markdown into a screenplay PDF.

PDFs are rendered in-process (app/services/script_renderer.py), so the Script
tab works offline. When MD2SCRIPT_URL is set, the hosted md2script converter is
used instead.
"""
import asyncio
import logging
import httpx
from datetime import datetime
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard
from app.api.dependencies import get_current_user
from app.services.av_script import render_av_pdf
from app.services.script_renderer import render_script_pdf
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/script", tags=["script"])

class ScriptRenderRequest(BaseModel):
    """Request to render a script to PDF."""
    markdown: str
    title: Optional[str] = "Screenplay"
    font_size: int = Field(12, ge=8, le=18)
    use_vector: bool = True
    # "av" is the two-column view: picture beside sound, timed at words_per_minute (issue #367)
    layout: Literal["screenplay", "av"] = "screenplay"
    words_per_minute: int = Field(150, ge=60, le=400)


def pdf_response(content: bytes, title: Optional[str]) -> Response:
    filename = "".join(c for c in (title or "Screenplay") if c.isalnum() or c in " _-").strip() or "Screenplay"
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}.pdf"'}
    )


async def render_locally(request: "ScriptRenderRequest") -> Response:
    try:
        # reportlab is CPU-bound; keep the event loop (and WebSockets) responsive
        if request.layout == "av":
            content = await asyncio.to_thread(
                render_av_pdf, request.markdown, request.title or "", 10, request.words_per_minute
            )
        else:
            content = await asyncio.to_thread(
                render_script_pdf, request.markdown, request.title or "", request.font_size
            )
    except Exception:
        logger.exception("Local script render failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to render script"
        )
    return pdf_response(content, request.title)


@router.post("/render")
async def render_script(
    request: ScriptRenderRequest,
    current_user: User = Depends(get_current_user)
):
    """
    Render markdown script to PDF, in-process unless MD2SCRIPT_URL is set.

    Args:
        request: Script render request with markdown content
        current_user: Current authenticated user

    Returns:
        PDF file
    """
    # The two-column view is drawn here; the outside service only knows the screenplay
    if not settings.MD2SCRIPT_URL or request.layout == "av":
        return await render_locally(request)

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                settings.MD2SCRIPT_URL,
                json={
                    "markdown": request.markdown,
                    "title": request.title,
                    "font_size": request.font_size,
                    "use_vector": request.use_vector
                }
            )

            if response.status_code != 200:
                logger.error(f"md2script error: {response.status_code} - {response.text}")
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Failed to render script"
                )

            return pdf_response(response.content, request.title)

    except httpx.TimeoutException:
        logger.error("md2script request timed out")
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Script rendering timed out"
        )
    except httpx.RequestError as e:
        logger.error(f"md2script request error: {e}")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to connect to script rendering service"
        )


@router.post("/storyboards/{storyboard_id}/render")
async def render_storyboard_script(
    storyboard_id: int,
    font_size: int = Query(12, ge=8, le=18),
    layout: Literal["screenplay", "av"] = Query("screenplay"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Render a storyboard's script to PDF: the script as written (#302), so
    comments are left out the way the renderer leaves them out of any script.
    `layout=av` gives the two-column view, timed at the owner's reading speed.
    """
    from app.api.storyboards import get_user_storyboard
    from app.services.script_sync import storyboard_markdown

    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    markdown = storyboard_markdown(db, storyboard)

    request = ScriptRenderRequest(
        markdown=markdown,
        title=storyboard.title,
        font_size=font_size,
        layout=layout,
        words_per_minute=min(400, max(60, storyboard.words_per_minute or 150)),
    )

    return await render_script(request, current_user)


class ScriptMarkdown(BaseModel):
    """A storyboard's script as the editor shows it."""
    markdown: str = Field(..., max_length=1_000_000)


class ScriptWrite(ScriptMarkdown):
    """A script to save. `keep_version` keeps the one it replaces in History even when the
    last version is recent, as an import does (issue #366)."""
    keep_version: bool = False


class ScriptWriteResult(BaseModel):
    scenes: int
    shots: int
    created: int
    updated: int
    deleted: int
    warnings: list[str]
    # Characters the save added or removed (issue #328)
    characters_added: list[str] = []
    characters_removed: list[str] = []


@router.get("/storyboards/{storyboard_id}/markdown", response_model=ScriptMarkdown)
async def get_storyboard_markdown(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """The storyboard's script in md2script markdown, built from its cards."""
    from app.api.storyboards import get_user_storyboard
    from app.services.script_sync import storyboard_markdown

    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return {"markdown": storyboard_markdown(db, storyboard)}


@router.put("/storyboards/{storyboard_id}/markdown", response_model=ScriptWriteResult)
async def put_storyboard_markdown(
    storyboard_id: int,
    script: ScriptWrite,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Replace the storyboard's script: the markdown is parsed into scene and shot
    cards exactly as the editor does, and open editors update live.
    """
    from app.api.storyboards import get_user_storyboard
    from app.services.script_sync import write_script

    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    return await write_script(db, storyboard_id, script.markdown, current_user,
                              keep_version=script.keep_version)


class ScriptVersionSummary(BaseModel):
    id: int
    created_at: datetime
    author: Optional[str] = None
    lines: int


class ScriptVersionDetail(ScriptVersionSummary):
    markdown: str


def version_summary(version) -> dict:
    return {
        "id": version.id,
        "created_at": version.created_at,
        "author": version.user.username if version.user else None,
        "lines": len(version.markdown.splitlines()),
    }


def get_version(db: Session, storyboard_id: int, version_id: int):
    from app.models import ScriptVersion
    version = db.query(ScriptVersion).filter(
        ScriptVersion.id == version_id, ScriptVersion.storyboard_id == storyboard_id
    ).first()
    if version is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That version of the script isn't here.")
    return version


@router.get("/storyboards/{storyboard_id}/versions", response_model=list[ScriptVersionSummary])
async def list_script_versions(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Earlier versions of the script, newest first (#300)."""
    from app.api.storyboards import get_user_storyboard

    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return [version_summary(v) for v in storyboard.script_versions]


@router.get("/storyboards/{storyboard_id}/versions/{version_id}", response_model=ScriptVersionDetail)
async def get_script_version(
    storyboard_id: int,
    version_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """One earlier version of the script, in full."""
    from app.api.storyboards import get_user_storyboard

    await get_user_storyboard(storyboard_id, current_user, db)
    version = get_version(db, storyboard_id, version_id)
    return {**version_summary(version), "markdown": version.markdown}


@router.post("/storyboards/{storyboard_id}/versions/{version_id}/restore", response_model=ScriptWriteResult)
async def restore_script_version(
    storyboard_id: int,
    version_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Put an earlier version back. The script it replaces is kept as a version too."""
    from app.api.storyboards import get_user_storyboard
    from app.services.script_sync import write_script

    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    version = get_version(db, storyboard_id, version_id)
    return await write_script(db, storyboard_id, version.markdown, current_user, keep_version=True)
