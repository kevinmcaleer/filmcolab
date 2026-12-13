"""
Write a markdown script into a storyboard's cards (Issue #80).

The same index-by-index sync the editor does in syncMarkdownToCardsRealtime:
scene N updates scene N, shot M of a scene updates shot M, extra cards are
created and missing ones deleted. It goes through the card API handlers, so
the permission checks, card limits and WebSocket broadcasts are the same as
when the editor saves.

The markdown itself is stored first, as typed (epic #303), so nothing written
is lost even when the card sync fails part way.
"""
import logging
from typing import Dict, List

from sqlalchemy.orm import Session

from typing import Optional

from app.models import Card, Character, Storyboard, User
from app.services.scene_migration import get_hierarchical_cards
from app.services.script_parser import (
    EditorCard, EditorScene, cards_to_markdown, insert_missing_shot_markers, parse_editor_scenes,
)
from app.services.script_versions import save_script
from app.services.script_store import (
    align_cards, flat_cards, is_writing_script, merge_cards_into_script, parsed_signature, stored_signature,
    writing_script,
)

logger = logging.getLogger(__name__)

TITLE_LIMIT = 255


def storyboard_markdown(db: Session, storyboard) -> str:
    """The stored script, or for a project not saved since #295 one built from its cards."""
    if storyboard.script_markdown is not None:
        return storyboard.script_markdown
    return markdown_from_cards(db, storyboard)


def markdown_from_cards(db: Session, storyboard) -> str:
    """The script built from the cards, as the editor did before #295."""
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


async def write_script(db: Session, storyboard_id: int, markdown: str, user: User,
                       keep_version: bool = False) -> Dict:
    """Store the markdown, then sync the cards to it; returns counts and parser warnings."""
    # As in the editor, text that is in no shot gets a `! SHOT` line
    markdown, markers_added = insert_missing_shot_markers(markdown)
    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    # Timed at the owner's reading speed, as the editor times it (issue #326)
    parsed = parse_editor_scenes(markdown, storyboard.words_per_minute)
    warnings = []
    if markers_added:
        warnings.append(f"Added {markers_added} ! SHOT line{'s' if markers_added != 1 else ''} so all of the text is in a shot")

    save_script(db, storyboard, markdown, user.id, keep_version=keep_version)

    with writing_script():
        counts = await _sync_cards(db, storyboard_id, parsed, user)

    # Characters follow the script too (issues #328 and #355)
    from app.services.character_sync import sync_characters
    db.refresh(storyboard)
    characters = sync_characters(db, storyboard, markdown)

    logger.info("Script written to storyboard %s by user %s: %s", storyboard_id, user.id, counts)
    return {**counts, "scenes": len(parsed), "shots": sum(len(s.shots) for s in parsed), "warnings": warnings,
            "characters_added": characters["added"], "characters_removed": characters["removed"]}


async def _sync_cards(db: Session, storyboard_id: int, parsed: List[EditorScene], user: User) -> Dict:
    """
    Bring the cards in line with the parsed script, keeping each card's id
    (and its pictures, status and comments) when it is still there: cards are
    matched by content, not by where they stand. Returns counts.
    """
    # Imported here: app.api.cards imports the services package
    from app.api.card_schemas import CardCreate, CardUpdate
    from app.api.cards import create_card, delete_card, update_card
    from app.services.websocket_manager import manager as ws_manager

    existing_scenes = get_hierarchical_cards(db, storyboard_id)["scenes"]
    existing = flat_cards(existing_scenes)
    scene_of = {shot["id"]: scene["id"] for scene in existing_scenes for shot in scene.get("shots") or []}
    wanted = [card for scene in parsed for card in (_scene_card(scene), *scene.shots)]
    matches = align_cards([stored_signature(c) for c in existing], [parsed_signature(c) for c in wanted])
    counts = {"created": 0, "updated": 0, "deleted": 0}

    # Every card's id in script order: matched ones first, new ones as created
    ids: List[Optional[int]] = [existing[i]["id"] if i is not None else None for i in matches]
    for card, index in zip(wanted, matches):
        if index is not None and _changed(existing[index], card):
            await update_card(storyboard_id, existing[index]["id"], CardUpdate(**_fields(card)),
                              current_user=user, db=db)
            counts["updated"] += 1

    scene_id = None
    for position, (card, card_id) in enumerate(zip(wanted, ids)):
        if card.type == "scene" and card_id is None:
            created = await create_card(storyboard_id, CardCreate(card_type="scene", **_fields(card)),
                                        current_user=user, db=db)
            ids[position] = scene_id = created.id
            counts["created"] += 1
        elif card.type == "scene":
            scene_id = card_id
        elif card_id is None:
            created = await create_card(
                storyboard_id, CardCreate(card_type="shot", parent_card_id=scene_id, **_fields(card)),
                current_user=user, db=db)
            ids[position] = created.id
            counts["created"] += 1

    moved = _put_in_order(db, wanted, ids)

    # A deleted scene takes the shots still under it; every shot that stays
    # has been moved out from under it above
    kept = set(ids)
    gone = {c["id"] for c in existing if c["id"] not in kept}
    for card in existing:
        if card["id"] in gone and scene_of.get(card["id"]) not in gone:
            await delete_card(storyboard_id, card["id"], current_user=user, db=db)
            counts["deleted"] += 1

    if moved:
        await ws_manager.broadcast_card_reordered(storyboard_id, ids[0], 1, user.id)
    return counts


def _scene_card(scene: EditorScene) -> EditorCard:
    return EditorCard("scene", scene.title, content=scene.content)


def _fields(card: EditorCard) -> Dict:
    if card.type == "scene":
        return {"title": card.title[:TITLE_LIMIT], "markdown_content": card.content or ""}
    return _shot_fields(card)


def _changed(existing: dict, card: EditorCard) -> bool:
    if card.type == "scene":
        return (existing.get("title") or "").strip() != card.title[:TITLE_LIMIT].strip() \
            or (existing.get("markdown_content") or "").strip() != (card.content or "").strip()
    return _shot_changed(existing, card)


def _put_in_order(db: Session, wanted: List[EditorCard], ids: List[int]) -> int:
    """Scene positions, and each shot's scene and position, as in the script; returns how many moved."""
    records = {c.id: c for c in db.query(Card).filter(Card.id.in_(ids)).all()}
    moved = 0
    scene_number = 0
    shot_number = 0
    scene_id = None
    for card, card_id in zip(wanted, ids):
        record = records[card_id]
        if card.type == "scene":
            scene_number += 1
            shot_number = 0
            scene_id = card_id
            place = (None, scene_number)
        else:
            shot_number += 1
            place = (scene_id, shot_number)
        if (record.parent_card_id, record.position) != place:
            record.parent_card_id, record.position = place
            moved += 1
    db.commit()
    return moved


def merge_card_changes(db: Session, storyboard_id: int, user_id: Optional[int] = None) -> None:
    """
    After cards change outside the editor, write the change into the stored
    script. Saves from the editor skip this: the script is already the truth.
    """
    if is_writing_script():
        return
    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    if storyboard is None or storyboard.script_markdown is None:
        return
    merged = merge_cards_into_script(
        storyboard.script_markdown, get_hierarchical_cards(db, storyboard_id)["scenes"],
        storyboard.words_per_minute,
    )
    if merged != storyboard.script_markdown:
        save_script(db, storyboard, merged, user_id)
