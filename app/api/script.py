"""
Script rendering API - proxies to md2script service for PDF generation.
"""
import logging
import httpx
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard
from app.api.dependencies import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/script", tags=["script"])

# md2script service URL
MD2SCRIPT_URL = "https://md2script.kevs.wtf/convert-text"


class ScriptRenderRequest(BaseModel):
    """Request to render a script to PDF."""
    markdown: str
    title: Optional[str] = "Screenplay"
    font_size: int = 12
    use_vector: bool = True


@router.post("/render")
async def render_script(
    request: ScriptRenderRequest,
    current_user: User = Depends(get_current_user)
):
    """
    Render markdown script to PDF using md2script service.

    Args:
        request: Script render request with markdown content
        current_user: Current authenticated user

    Returns:
        PDF file
    """
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                MD2SCRIPT_URL,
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

            # Return the PDF
            return Response(
                content=response.content,
                media_type="application/pdf",
                headers={
                    "Content-Disposition": f'inline; filename="{request.title}.pdf"'
                }
            )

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
    font_size: int = 12,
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
    from app.models import Card

    # Get storyboard
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    # Get cards ordered by position
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()

    # Convert cards to screenplay markdown
    markdown_lines = [f"// Title: {storyboard.title}"]
    if storyboard.description:
        markdown_lines.append(f"// Description: {storyboard.description}")
    markdown_lines.append("")

    for card in cards:
        if card.card_type.value == "scene":
            markdown_lines.append(f"### {card.title.upper()}")
        elif card.card_type.value == "shot":
            markdown_lines.append(f"! {card.title}")

        markdown_lines.append("")

        if card.markdown_content:
            markdown_lines.append(card.markdown_content)
            markdown_lines.append("")

    markdown = "\n".join(markdown_lines)

    # Render via md2script
    request = ScriptRenderRequest(
        markdown=markdown,
        title=storyboard.title,
        font_size=font_size
    )

    return await render_script(request, current_user)
