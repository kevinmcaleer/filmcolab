"""
Lists API - Generates shot lists, call sheets, props lists, and location lists.
"""
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard
from app.models.storyboard import StoryboardCollaborator
from app.api.dependencies import get_current_user
from app.services.list_generators import (
    ShotListGenerator,
    CallSheetGenerator,
    PropsListGenerator,
    LocationsListGenerator
)
from app.services.creator_lists import (
    creator_lists, description_text, to_csv as creator_list_csv, to_dict as creator_list_dict,
    to_html as creator_list_html,
)
from app.services.breakdown_sheet import (
    all_needs, bring_csv, bring_dict, bring_html, by_scene_csv, by_scene_dict, by_scene_html, own_names, scene_needs,
)
from app.services.script_sync import storyboard_markdown

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/lists", tags=["lists"])


async def get_user_storyboard(
    storyboard_id: int,
    current_user: User,
    db: Session
) -> Storyboard:
    """Get storyboard with access check."""
    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    if not storyboard:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found"
        )

    # Check access
    if storyboard.user_id != current_user.id:
        collab = db.query(StoryboardCollaborator).filter(
            StoryboardCollaborator.storyboard_id == storyboard_id,
            StoryboardCollaborator.user_id == current_user.id
        ).first()
        if not collab:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied"
            )

    return storyboard


def _safe_filename(title: str) -> str:
    """Create safe filename from title."""
    return "".join(c for c in title if c.isalnum() or c in ' _-').replace(' ', '_')[:50]


@router.get("/storyboards/{storyboard_id}/shots")
async def get_shot_list(
    storyboard_id: int,
    format: str = Query("html", description="Output format: json, html, or csv"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Generate shot list for a storyboard.

    Returns a comprehensive list of all shots/scenes with:
    - Card position and type
    - Title and description
    - Duration and camera direction
    - Cast, locations, and props for each shot

    Args:
        storyboard_id: Storyboard ID
        format: Output format (json, html, or csv)
        current_user: Current authenticated user
        db: Database session

    Returns:
        Shot list in requested format
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    generator = ShotListGenerator(db, storyboard_id)

    if format == "html":
        html_content = generator.to_html(storyboard.title)
        return Response(
            content=html_content,
            media_type="text/html"
        )

    if format == "csv":
        csv_content = generator.to_csv()
        filename = f"{_safe_filename(storyboard.title)}_shot_list.csv"
        return Response(
            content=csv_content,
            media_type="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"'
            }
        )

    return generator.to_dict()


@router.get("/storyboards/{storyboard_id}/callsheet")
async def get_call_sheet(
    storyboard_id: int,
    format: str = Query("html", description="Output format: json, html, or csv"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Generate call sheet for a storyboard.

    Returns a list of all characters/cast members with:
    - Character name
    - Actor name and contact info (if assigned)
    - All scenes they appear in
    - Total screen time

    Args:
        storyboard_id: Storyboard ID
        format: Output format (json, html, or csv)
        current_user: Current authenticated user
        db: Database session

    Returns:
        Call sheet in requested format
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    generator = CallSheetGenerator(db, storyboard_id)

    if format == "html":
        html_content = generator.to_html(storyboard.title)
        return Response(
            content=html_content,
            media_type="text/html"
        )

    if format == "csv":
        csv_content = generator.to_csv()
        filename = f"{_safe_filename(storyboard.title)}_call_sheet.csv"
        return Response(
            content=csv_content,
            media_type="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"'
            }
        )

    return generator.to_dict()


@router.get("/storyboards/{storyboard_id}/props")
async def get_props_list(
    storyboard_id: int,
    format: str = Query("html", description="Output format: json, html, or csv"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Generate props list for a storyboard.

    Returns a list of all props with:
    - Prop name and description
    - Total quantity needed
    - All scenes where prop appears

    Args:
        storyboard_id: Storyboard ID
        format: Output format (json, html, or csv)
        current_user: Current authenticated user
        db: Database session

    Returns:
        Props list in requested format
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    generator = PropsListGenerator(db, storyboard_id)

    if format == "html":
        html_content = generator.to_html(storyboard.title)
        return Response(
            content=html_content,
            media_type="text/html"
        )

    if format == "csv":
        csv_content = generator.to_csv()
        filename = f"{_safe_filename(storyboard.title)}_props_list.csv"
        return Response(
            content=csv_content,
            media_type="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"'
            }
        )

    return generator.to_dict()


@router.get("/storyboards/{storyboard_id}/locations")
async def get_locations_list(
    storyboard_id: int,
    format: str = Query("html", description="Output format: json, html, or csv"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Generate locations list for a storyboard.

    Returns a list of all filming locations with:
    - Location name and address
    - Description and notes
    - All scenes filmed at each location
    - Total shooting time per location

    Args:
        storyboard_id: Storyboard ID
        format: Output format (json, html, or csv)
        current_user: Current authenticated user
        db: Database session

    Returns:
        Locations list in requested format
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    generator = LocationsListGenerator(db, storyboard_id)

    if format == "html":
        html_content = generator.to_html(storyboard.title)
        return Response(
            content=html_content,
            media_type="text/html"
        )

    if format == "csv":
        csv_content = generator.to_csv()
        filename = f"{_safe_filename(storyboard.title)}_locations.csv"
        return Response(
            content=csv_content,
            media_type="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"'
            }
        )

    return generator.to_dict()




def needs_list_response(storyboard: Storyboard, markdown: str, list_key: str, format: str):
    """What the script needs, scene by scene (`byscene`) or all together (`bring`) (issue #363)."""
    style = storyboard.effective_writing_style
    by_scene = list_key == "byscene"
    own = own_names(storyboard.breakdown_choices)
    data = scene_needs(markdown, own) if by_scene else all_needs(markdown, own)
    if format == "html":
        return Response(content=(by_scene_html if by_scene else bring_html)(data, style), media_type="text/html")
    if format == "csv":
        name = "by_scene" if by_scene else "to_bring"
        return Response(
            content=(by_scene_csv if by_scene else bring_csv)(data, style),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{_safe_filename(storyboard.title)}_{name}.csv"'}
        )
    return (by_scene_dict if by_scene else bring_dict)(data, style)


# The lists a solo creator needs (issue #327): read from the script each time.
# Declared after the fixed lists above so their paths keep matching first.
@router.get("/storyboards/{storyboard_id}/{list_key}")
async def get_creator_list(
    storyboard_id: int,
    list_key: Literal["broll", "screen", "graphics", "links", "byscene", "bring"],
    format: str = Query("html", description="Output format: json, html, csv, or text (parts and links only)"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    B-roll to capture, screen recordings, graphics and on-screen text, or parts
    and links, from the project's script. `format=text` gives the parts and
    links as plain text for a video description.

    `byscene` is each scene with who speaks in it, its parts and its props;
    `bring` is every part and prop once, with the shots that need it (issue #363).
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    markdown = storyboard_markdown(db, storyboard)
    if list_key in ("byscene", "bring"):
        return needs_list_response(storyboard, markdown, list_key, format)
    items = creator_lists(markdown)[list_key]

    if format == "html":
        return Response(content=creator_list_html(list_key, items, storyboard.id), media_type="text/html")
    if format == "csv":
        filename = f"{_safe_filename(storyboard.title)}_{list_key}.csv"
        return Response(
            content=creator_list_csv(list_key, items),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'}
        )
    if format == "text":
        if list_key != "links":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only parts and links come as text")
        return Response(content=description_text(items), media_type="text/plain")
    return creator_list_dict(list_key, items)
