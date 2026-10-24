"""
Write a markdown script into a storyboard's cards (Issue #80).

The same index-by-index sync the editor does in syncMarkdownToCardsRealtime:
scene N updates scene N, shot M of a scene updates shot M, extra cards are
created and missing ones deleted. It goes through the card API handlers, so
the permission checks, card limits and WebSocket broadcasts are the same as
when the editor saves.
"""
import logging
from typing import Dict, List

from sqlalchemy.orm import Session

from app.models import Character, User
from app.services.scene_migration import get_hierarchical_cards
from app.services.script_parser import (
    EditorCard, cards_to_markdown, insert_missing_shot_markers, parse_editor_scenes,
)

logger = logging.getLogger(__name__)

TITLE_LIMIT = 255


def storyboard_markdown(db: Session, storyboard) -> str:
    """The script the editor would show for this storyboard."""
    characters = db.query(Character).filter(
        Character.storyboard_id == storyboard.id
    ).order_by(Character.id).all()
    return cards_to_markdown(
        storyboard.title,
        storyboard.description,
        get_hierarchical_cards(db, storyboard.id)["scenes"],
        [{"name": c.name, "description": c.description, "character_notes": c.character_notes} for c in characters],
    )


def _shot_fields(shot: EditorCard) -> Dict:
    return {
        "title": shot.title[:TITLE_LIMIT],
        "markdown_content": shot.content or "",
        "camera_direction": shot.camera_direction or None,
        "duration": shot.duration or None,
    }


def _shot_changed(existing: dict, shot: EditorCard) -> bool:
    return (
        (existing.get("title") or "").strip() != shot.title[:TITLE_LIMIT].strip()
        or (existing.get("markdown_content") or "").strip() != (shot.content or "").strip()
        or (existing.get("camera_direction") or "") != (shot.camera_direction or "")
        or existing.get("duration") != shot.duration
    )


async def write_script(db: Session, storyboard_id: int, markdown: str, user: User) -> Dict:
    """Sync the cards to the markdown; returns counts and parser warnings."""
    # Imported here: app.api.cards imports the services package
    from app.api.card_schemas import CardCreate, CardUpdate
    from app.api.cards import create_card, delete_card, update_card

    # As in the editor, text straight after a scene heading becomes a `! SHOT`
    markdown, markers_added = insert_missing_shot_markers(markdown)
    parsed = parse_editor_scenes(markdown)
    warnings = []
    if markers_added:
        warnings.append(f"Added ! SHOT after {markers_added} scene heading(s) followed directly by text")
    existing: List[dict] = get_hierarchical_cards(db, storyboard_id)["scenes"]
    counts = {"created": 0, "updated": 0, "deleted": 0}

    async def create(data: Dict):
        card = await create_card(storyboard_id, CardCreate(**data), current_user=user, db=db)
        counts["created"] += 1
        return card

    async def update(card_id: int, data: Dict):
        await update_card(storyboard_id, card_id, CardUpdate(**data), current_user=user, db=db)
        counts["updated"] += 1

    async def delete(card_id: int):
        await delete_card(storyboard_id, card_id, current_user=user, db=db)
        counts["deleted"] += 1

    for index, scene in enumerate(parsed):
        title = scene.title[:TITLE_LIMIT]
        if index < len(existing):
            current = existing[index]
            scene_id = current["id"]
            if (current.get("title") or "").strip() != title.strip() \
                    or (current.get("markdown_content") or "").strip() != scene.content.strip():
                await update(scene_id, {"title": title, "markdown_content": scene.content})
            shots = current.get("shots") or []
        else:
            created = await create({"title": title, "card_type": "scene", "markdown_content": scene.content})
            scene_id, shots = created.id, []

        for position, shot in enumerate(scene.shots):
            if position < len(shots):
                if _shot_changed(shots[position], shot):
                    await update(shots[position]["id"], _shot_fields(shot))
            else:
                await create({**_shot_fields(shot), "card_type": "shot", "parent_card_id": scene_id})
        for extra in shots[len(scene.shots):]:
            await delete(extra["id"])

    # Deleting a scene deletes its shots with it
    for extra in existing[len(parsed):]:
        await delete(extra["id"])

    logger.info("Script written to storyboard %s by user %s: %s", storyboard_id, user.id, counts)
    return {**counts, "scenes": len(parsed), "shots": sum(len(s.shots) for s in parsed), "warnings": warnings}
