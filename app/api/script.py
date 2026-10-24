"""
Script rendering API: turns md2script markdown into a screenplay PDF.

PDFs are rendered in-process (app/services/script_renderer.py), so the Script
tab works offline. When MD2SCRIPT_URL is set, the hosted md2script converter is
used instead.
"""
import asyncio
import logging
import httpx
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard
from app.api.dependencies import get_current_user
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
    if not settings.MD2SCRIPT_URL:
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
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Render a storyboard's script to PDF.

    This endpoint fetches the storyboard's cards and converts them to
    screenplay markdown format before rendering.

    Args:
        storyboard_id: Storyboard ID
        font_size: Font size for PDF (default 12)
        current_user: Current authenticated user
        db: Database session

    Returns:
        PDF file
    """
    from app.api.storyboards import get_user_storyboard
    from app.services.scene_migration import get_hierarchical_cards

    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    # Scenes in order, each followed by its shots
    markdown_lines = [f"// Title: {storyboard.title}"]
    if storyboard.description:
        markdown_lines.append(f"// Description: {storyboard.description}")
    markdown_lines.append("")

    def add_content(card: dict) -> None:
        if card.get("markdown_content"):
            markdown_lines.append(card["markdown_content"])
            markdown_lines.append("")

    for scene in get_hierarchical_cards(db, storyboard_id)["scenes"]:
        markdown_lines.append(f"### {scene['title'].upper()}")
        markdown_lines.append("")
        add_content(scene)
        for shot in scene["shots"]:
            if shot["card_type"] == "shot":
                markdown_lines.append(f"! {shot.get('camera_direction') or 'SHOT'}")
                markdown_lines.append("")
            add_content(shot)

    markdown = "\n".join(markdown_lines)

    request = ScriptRenderRequest(
        markdown=markdown,
        title=storyboard.title,
        font_size=font_size
    )

    return await render_script(request, current_user)


class ScriptMarkdown(BaseModel):
    """A storyboard's script as the editor shows it."""
    markdown: str = Field(..., max_length=1_000_000)


class ScriptWriteResult(BaseModel):
    scenes: int
    shots: int
    created: int
    updated: int
    deleted: int
    warnings: list[str]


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
    script: ScriptMarkdown,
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
    return await write_script(db, storyboard_id, script.markdown, current_user)
