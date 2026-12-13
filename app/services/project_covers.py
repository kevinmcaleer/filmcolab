"""
Project covers (issue #479): the shots a project tile can draw its picture
from. The browser draws a cover from one shot with the layered thumbnails
(shot_thumbnails.js), so the list only has to send a few shots per project:
the one chosen as the cover, then the first shots in script order.
"""
from typing import Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

from app.models import Card, CardType

# Shots sent with each project: enough to find one that shows something
COVER_SHOTS = 5
# A cover needs a shot's first lines, not its whole script
COVER_TEXT_LENGTH = 240


def shots_in_script_order(cards: Iterable) -> Dict[int, List[int]]:
    """Each project's shot ids, scene by scene. `cards` are in position order per project."""
    scenes: Dict[int, Dict[object, List[int]]] = {}
    for card in cards:
        project = scenes.setdefault(card.storyboard_id, {})
        if card.card_type == CardType.SCENE:
            project.setdefault(card.id, [])
    for card in cards:
        if card.card_type != CardType.SHOT:
            continue
        project = scenes[card.storyboard_id]
        # A shot not filed under a scene comes after the scenes, in its own place
        project.setdefault(card.parent_card_id if card.parent_card_id in project else ("loose", card.id), []).append(card.id)
    return {storyboard_id: [shot for shots in project.values() for shot in shots]
            for storyboard_id, project in scenes.items()}


def cover_candidates(shot_ids: List[int], chosen: Optional[int]) -> List[int]:
    """The chosen cover shot first, if it is still a shot of the project, then the first few shots."""
    first = [chosen] if chosen in shot_ids else []
    return first + [shot for shot in shot_ids if shot != chosen][:COVER_SHOTS - len(first)]


def cover_shot(card: Card) -> dict:
    """What the browser needs to draw one shot."""
    return {
        "id": card.id,
        "title": card.title,
        "camera_direction": card.camera_direction,
        "markdown_content": (card.markdown_content or "")[:COVER_TEXT_LENGTH],
        "placeholder_config": card.placeholder_config,
    }


def cover_shots_for(wanted: Dict[int, List[int]], db: Session) -> Dict[int, List[dict]]:
    """The shots for each project's cover, in the order given, in one query."""
    ids = [shot for shots in wanted.values() for shot in shots]
    if not ids:
        return {storyboard_id: [] for storyboard_id in wanted}
    found = {card.id: card for card in db.query(Card).filter(Card.id.in_(ids))}
    return {storyboard_id: [cover_shot(found[shot]) for shot in shots if shot in found]
            for storyboard_id, shots in wanted.items()}
