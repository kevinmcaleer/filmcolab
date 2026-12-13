"""
Export API - Handles storyboard exports to various formats.
"""
import logging
import io
import zipfile
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, Card, CardType, CollaborationRole, ExportHistory, SequenceShotStart
from app.api.storyboards import get_storyboard_role, DEFAULT_SHOT_SECONDS
from app.services.workflow_steps import complete_auto_steps
from app.api.dependencies import get_current_user
from app.services.fcpxml_generator import (
    FCPXMLGenerator, FCPXMLCard, ScriptMarker, captions_fcpxml, captions_srt, script_captions, script_markers_fcpxml,
)
from app.services.script_parser import CUE_LABELS, shot_cues
from app.services.placeholder_layers import card_placeholder
from app.services.card_pictures import picture_bytes
from app.services.card_order import ordered_cards
from app.services.script_sync import storyboard_markdown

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


def fcpxml_card(card: Card, seconds: int, placeholder_filename: Optional[str] = None,
                notes: Optional[List[str]] = None) -> FCPXMLCard:
    """A card as the FCPXML generator takes it, with its production notes."""
    return FCPXMLCard(
        id=card.id,
        title=card.title,
        card_type=card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
        duration=seconds,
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
        notes=notes or [],
    )


EXPORT_DEFAULT_SECONDS = 5


def export_cards(storyboard_id: int, db: Session) -> List[Card]:
    """
    The cards the full FCPXML export puts on the timeline, in timeline order:
    scenes and shots. Note cards go in their scene's clip note (issue #141).
    """
    return [card for card in ordered_cards(db, storyboard_id) if card.card_type != CardType.NOTE]


def note_card_text(card: Card) -> str:
    """A note card as one line of its scene's clip note."""
    content = " ".join((card.markdown_content or "").split())
    return f"{card.title}: {content}" if content else card.title


def export_scene_notes(storyboard_id: int, db: Session) -> Dict[int, List[str]]:
    """Each scene's note cards, in order, by scene id."""
    notes = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.NOTE,
        Card.parent_card_id.isnot(None)
    ).order_by(Card.position, Card.id).all()
    by_scene: Dict[int, List[str]] = {}
    for note in notes:
        by_scene.setdefault(note.parent_card_id, []).append(note_card_text(note))
    return by_scene


def export_seconds(card: Card) -> int:
    """How long a card runs in the full FCPXML export."""
    return card.duration or EXPORT_DEFAULT_SECONDS



def export_starts(storyboard_id: int, db: Session) -> Dict[int, float]:
    """
    Where each card starts in the full FCPXML export, in seconds: the clock
    the Final Cut timeline uses once the project is dragged in. The panel's
    companion page counts shots only, so times made there are moved onto
    this clock with it (issue #384).
    """
    starts, offset = {}, 0
    for card in export_cards(storyboard_id, db):
        starts[card.id] = offset
        offset += export_seconds(card)
    return starts


def export_filename(title: str) -> str:
    """A project title made safe for a download's file name."""
    safe_title = "".join(c for c in title if c.isalnum() or c in ' _-')
    return safe_title.replace(' ', '_')[:50]

@router.get("/storyboards/{storyboard_id}/fcpxml/timeline")
async def export_fcpxml_timeline(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Where each card sits in the full FCPXML export's project, in seconds from
    its start. The Final Cut panel maps the playhead to a shot with this
    (issues #147, #151), so it always agrees with the export.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    entries = []
    offset = 0
    for card in export_cards(storyboard_id, db):
        seconds = export_seconds(card)
        entries.append({
            "card_id": card.id,
            "card_type": card.card_type.value if hasattr(card.card_type, "value") else str(card.card_type),
            "title": card.title,
            "start": offset,
            "duration": seconds,
        })
        offset += seconds
    return {"project_name": storyboard.title, "duration": offset, "cards": entries}


@router.get("/storyboards/{storyboard_id}/fcpxml/project")
async def export_fcpxml_project(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    The full export as one FCPXML document rather than a ZIP, for dragging the
    whole project out of the Final Cut panel (issue #150).
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    cards = export_cards(storyboard_id, db)
    if not cards:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This project has no scenes or shots yet")
    notes = export_scene_notes(storyboard_id, db)
    generator = FCPXMLGenerator(storyboard_title=storyboard.title, storyboard_description=storyboard.description)
    content = generator.generate([fcpxml_card(card, export_seconds(card), notes=notes.get(card.id))
                                  for card in cards])
    return Response(content=content, media_type="application/xml")


def shots_for_drag(card: Card, db: Session) -> List[Card]:
    """A scene's shots in order, or the shot itself."""
    if card.card_type == CardType.SCENE:
        return db.query(Card).filter(
            Card.parent_card_id == card.id,
            Card.card_type == CardType.SHOT
        ).order_by(Card.position).all()
    return [card]


def real_cut_starts(storyboard_id: int, sequence_name: str, db: Session) -> Dict[int, float]:
    """
    Where each shot starts in a real Final Cut edit (issue #390), as the edit
    companion works it out: pinned shots start where they were tapped, the
    others follow the shot before at their planned length. Scenes take no
    time; they start with their first shot.
    """
    pins = {row.card_id: row.start_seconds for row in db.query(SequenceShotStart).filter(
        SequenceShotStart.storyboard_id == storyboard_id, SequenceShotStart.sequence_name == sequence_name)}
    starts, start, previous = {}, 0.0, 0.0
    waiting_scenes = []
    for card in export_cards(storyboard_id, db):
        if card.card_type == CardType.SCENE:
            waiting_scenes.append(card.id)
            continue
        if card.card_type != CardType.SHOT:
            continue
        if card.id in pins:
            start = max(pins[card.id], previous)
        starts[card.id] = start
        for scene_id in waiting_scenes:
            starts[scene_id] = start
        waiting_scenes = []
        previous = start
        start += card.duration or DEFAULT_SHOT_SECONDS
    for scene_id in waiting_scenes:
        starts[scene_id] = start
    return starts


@router.get("/storyboards/{storyboard_id}/fcpxml/script-markers")
async def export_script_markers(
    storyboard_id: int,
    sequence: Optional[str] = Query(None, max_length=255),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Markers made from the script to drag onto the edit (issue #388): a chapter
    marker at each scene and a to-do marker on each shot with a `// B-roll:`
    or `// On screen:` cue. Timed like FilmColab's export, or, with
    `sequence`, like that real Final Cut edit (its "Starts here" pins, #390).
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    name = (sequence or "").strip()
    starts = real_cut_starts(storyboard_id, name, db) if name else export_starts(storyboard_id, db)
    markers = []
    for card in export_cards(storyboard_id, db):
        if card.id not in starts:
            continue
        if card.card_type == CardType.SCENE:
            markers.append(ScriptMarker(starts[card.id], "chapter", card.title))
        elif card.card_type == CardType.SHOT:
            for kind, text in shot_cues(card.markdown_content or ""):
                markers.append(ScriptMarker(starts[card.id], "todo", f"{CUE_LABELS[kind]}: {text}",
                                            note=f"{card.title}: {CUE_LABELS[kind]}: {text}"))
    if not markers:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="No scenes or B-roll and on-screen cues to mark yet")
    content = script_markers_fcpxml(storyboard.title, markers)
    return Response(content=content, media_type="application/xml")


def shot_spans(storyboard_id: int, sequence_name: str, db: Session) -> list:
    """
    (markdown, start, length) for each shot in edit order: as in FilmColab's
    export, or in a real cut when `sequence_name` is given, where a shot runs
    until the next one starts (#390).
    """
    cards = export_cards(storyboard_id, db)
    if not sequence_name:
        starts = export_starts(storyboard_id, db)
        return [(card.markdown_content, starts[card.id], export_seconds(card))
                for card in cards if card.card_type == CardType.SHOT]
    starts = real_cut_starts(storyboard_id, sequence_name, db)
    shots = [card for card in cards if card.card_type == CardType.SHOT]
    spans = []
    for index, card in enumerate(shots):
        start = starts[card.id]
        planned = card.duration or DEFAULT_SHOT_SECONDS
        following = starts[shots[index + 1].id] if index + 1 < len(shots) else None
        length = following - start if following is not None and following > start else planned
        spans.append((card.markdown_content, start, length))
    return spans


@router.get("/storyboards/{storyboard_id}/fcpxml/captions")
async def export_script_captions(
    storyboard_id: int,
    sequence: Optional[str] = Query(None, max_length=255),
    format: str = Query("fcpxml", pattern="^(fcpxml|srt)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Captions made from the script (issue #389): each shot's spoken lines in
    two-line chunks over the shot, as FCPXML to drop at the start of the edit
    or as SRT. Timed like the export, or like a real cut with `sequence`.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    spans = script_captions(shot_spans(storyboard_id, (sequence or "").strip(), db))
    if not spans:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="The script has no spoken lines yet")
    if format == "srt":
        return Response(content=captions_srt(spans), media_type="application/x-subrip",
                        headers={"Content-Disposition": f'attachment; filename="{export_filename(storyboard.title)}.srt"'})
    return Response(content=captions_fcpxml(storyboard.title, spans), media_type="application/xml")


TITLE_MAX_SECONDS = 60


@router.get("/storyboards/{storyboard_id}/fcpxml/title")
async def export_title_fcpxml(
    storyboard_id: int,
    text: str = Query(..., min_length=1, max_length=500),
    seconds: float = Query(DEFAULT_SHOT_SECONDS, gt=0, le=TITLE_MAX_SECONDS),
    lower_third: bool = False,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    A line of the script as a Basic Title to drop on a Final Cut timeline.
    The panel's Script tab drags this for on-screen text cues and selected
    text (issue #386).
    """
    await get_user_storyboard(storyboard_id, current_user, db)
    if not text.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The title has no text")
    content = FCPXMLGenerator(storyboard_title="Title").generate_title_clip(text, seconds, lower_third)
    return Response(content=content, media_type="application/xml")


@router.get("/storyboards/{storyboard_id}/fcpxml/cards/{card_id}")
async def export_card_fcpxml(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    FCPXML for one scene (its shots) or one shot, as a compound clip to drop on
    a Final Cut timeline. The Final Cut panel drags this (issues #147, #150).
    Shots without a length run DEFAULT_SHOT_SECONDS, as on the storyboard page.
    """
    await get_user_storyboard(storyboard_id, current_user, db)
    card = db.query(Card).filter(Card.id == card_id, Card.storyboard_id == storyboard_id).first()
    if not card or card.card_type == CardType.NOTE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scene or shot not found")

    shots = shots_for_drag(card, db)
    if not shots:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This scene has no shots yet")

    generator = FCPXMLGenerator(storyboard_title=card.title)
    content = generator.generate_clip(
        [fcpxml_card(shot, shot.duration or DEFAULT_SHOT_SECONDS) for shot in shots],
        name=card.title
    )
    return Response(content=content, media_type="application/xml")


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

    cards = export_cards(storyboard_id, db)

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
            notes = export_scene_notes(storyboard_id, db)
            for i, card in enumerate(cards):
                # Generate placeholder image
                # Your own picture when the shot has one (issue #329), else the drawn still
                own = picture_bytes(card.picture_key) if card.picture_key else None
                if own:
                    placeholder_filename = f"shot_{i+1}.jpg"
                    placeholder_bytes = own
                else:
                    placeholder_filename = f"placeholder_{i+1}.png"
                    placeholder_bytes = card_placeholder(card.placeholder_config, card.camera_direction)

                # Add placeholder to ZIP
                zip_file.writestr(f"Media/{placeholder_filename}", placeholder_bytes)

                fcpxml_cards.append(fcpxml_card(card, export_seconds(card), placeholder_filename,
                                                notes=notes.get(card.id)))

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

    except Exception:
        # The traceback goes to the log; the browser gets no internals (#62)
        logger.exception("Failed to generate FCPXML for storyboard %s", storyboard_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Couldn't make the Final Cut Pro export. Try again, and if it keeps failing, check the server log."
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

    cards = ordered_cards(db, storyboard_id)

    # Build export data
    export_data = {
        "storyboard": {
            "id": storyboard.id,
            "title": storyboard.title,
            "description": storyboard.description,
            "created_at": storyboard.created_at.isoformat() if storyboard.created_at else None,
            "updated_at": storyboard.updated_at.isoformat() if storyboard.updated_at else None,
        },
        # The script as written, comments and all (#302): the cards are built from it
        "script": storyboard_markdown(db, storyboard),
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

    filename = f"{export_filename(storyboard.title)}.json"

    return Response(
        content=json.dumps(export_data, indent=2),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        }
    )


@router.get("/storyboards/{storyboard_id}/markdown")
async def export_markdown(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """The script exactly as written, as a .md file to download (#302)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return Response(
        content=storyboard_markdown(db, storyboard),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{export_filename(storyboard.title)}.md"'},
    )
