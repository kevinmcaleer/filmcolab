"""
Export API - Handles storyboard exports to various formats.
"""
import logging
import io
import zipfile
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, Card, CollaborationRole, ExportHistory
from app.api.storyboards import get_storyboard_role
from app.services.workflow_steps import complete_auto_steps
from app.api.dependencies import get_current_user
from app.services.fcpxml_generator import FCPXMLGenerator, FCPXMLCard
from app.services.placeholder_layers import card_placeholder

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/export", tags=["export"])


async def get_user_storyboard(
    storyboard_id: int,
    current_user: User,
    db: Session
) -> Storyboard:
    """Get storyboard with access check."""
    from app.models import StoryboardCollaborator

    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    if not storyboard:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found"
        )

    # Check access - use user_id field from Storyboard model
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


@router.get("/storyboards/{storyboard_id}/fcpxml")
async def export_fcpxml(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Export storyboard to Final Cut Pro XML format.

    The FCPXML file includes:
    - Each card as a separate clip
    - Placeholder visuals (grey background)
    - Script/dialogue as text overlay at bottom
    - Card title and info as header at top
    - Markers at each card transition
    - Duration matching card settings

    Args:
        storyboard_id: Storyboard ID to export
        current_user: Current authenticated user
        db: Database session

    Returns:
        FCPXML file as download
    """
    # Get storyboard with access check
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    # Get cards ordered by position
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()

    if not cards:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Storyboard has no cards to export"
        )

    try:
        # Create safe filename base
        safe_title = "".join(c for c in storyboard.title if c.isalnum() or c in ' _-')
        safe_title = safe_title.replace(' ', '_')[:50]

        # Create ZIP buffer
        zip_buffer = io.BytesIO()

        with zipfile.ZipFile(zip_buffer, 'w', zipfile.ZIP_DEFLATED) as zip_file:
            # Generate placeholder images and build FCPXMLCard list
            fcpxml_cards = []
            for i, card in enumerate(cards):
                # Generate placeholder image
                placeholder_filename = f"placeholder_{i+1}.png"
                placeholder_bytes = card_placeholder(card.placeholder_config, card.camera_direction)

                # Add placeholder to ZIP
                zip_file.writestr(f"Media/{placeholder_filename}", placeholder_bytes)

                # Create FCPXMLCard with placeholder filename
                fcpxml_cards.append(FCPXMLCard(
                    id=card.id,
                    title=card.title,
                    card_type=card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                    duration=card.duration or 5,
                    markdown_content=card.markdown_content,
                    camera_direction=card.camera_direction,
                    position=card.position,
                    placeholder_filename=placeholder_filename,
                    shot_status=card.shot_status or "planned",
                    shoot_note=card.shoot_note,
                    cast=sorted({c.character.name for c in card.cast if c.character}),
                    props=[f"{p.prop.name} ({p.quantity})" if (p.quantity or 1) > 1 else p.prop.name
                           for p in card.props if p.prop],
                    locations=sorted({loc.location.name for loc in card.locations if loc.location}),
                ))

            # Generate FCPXML
            generator = FCPXMLGenerator(
                storyboard_title=storyboard.title,
                storyboard_description=storyboard.description,
                media_folder="Media"
            )
            fcpxml_content = generator.generate(fcpxml_cards)

            # Add FCPXML to ZIP
            zip_file.writestr(f"{safe_title}.fcpxml", fcpxml_content)

        # Get ZIP content
        zip_buffer.seek(0)
        zip_content = zip_buffer.getvalue()

        filename = f"{safe_title}_fcpxml.zip"

        logger.info(f"Exported storyboard {storyboard_id} to FCPXML ZIP for user {current_user.id}")
        # An owner's or editor's export completes the "send to Final Cut Pro" step (issue #198)
        if get_storyboard_role(storyboard, current_user, db) != CollaborationRole.VIEWER:
            db.add(ExportHistory(storyboard_id=storyboard_id, user_id=current_user.id, export_type="fcpxml"))
            complete_auto_steps(storyboard_id, "fcpxml_exported", db)
            db.commit()

        return Response(
            content=zip_content,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"'
            }
        )

    except Exception as e:
        import traceback
        error_details = traceback.format_exc()
        logger.error(f"Failed to generate FCPXML for storyboard {storyboard_id}: {e}\n{error_details}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to generate FCPXML export: {str(e)}"
        )


@router.get("/storyboards/{storyboard_id}/json")
async def export_json(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Export storyboard to JSON format.

    Args:
        storyboard_id: Storyboard ID to export
        current_user: Current authenticated user
        db: Database session

    Returns:
        JSON file as download
    """
    import json

    # Get storyboard with access check
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    # Get cards ordered by position
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()

    # Build export data
    export_data = {
        "storyboard": {
            "id": storyboard.id,
            "title": storyboard.title,
            "description": storyboard.description,
            "created_at": storyboard.created_at.isoformat() if storyboard.created_at else None,
            "updated_at": storyboard.updated_at.isoformat() if storyboard.updated_at else None,
        },
        "cards": [
            {
                "id": card.id,
                "title": card.title,
                "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                "position": card.position,
                "duration": card.duration,
                "camera_direction": card.camera_direction,
                "markdown_content": card.markdown_content,
            }
            for card in cards
        ],
        "export_info": {
            "format": "markdownfilm_json",
            "version": "1.0",
            "exported_by": current_user.username,
        }
    }

    # Create safe filename
    safe_title = "".join(c for c in storyboard.title if c.isalnum() or c in ' _-')
    safe_title = safe_title.replace(' ', '_')[:50]
    filename = f"{safe_title}.json"

    return Response(
        content=json.dumps(export_data, indent=2),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        }
    )
