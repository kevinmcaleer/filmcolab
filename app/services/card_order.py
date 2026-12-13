"""
Story order for a storyboard's cards (issue #58).

Card.position is scoped: scenes are numbered among scenes, shots and notes
within their scene. Ordering the whole storyboard by position interleaves
them, so anything that reads every card in order uses ordered_cards.
"""
from collections import defaultdict
from typing import Dict, List

from sqlalchemy.orm import Session

from app.models import Card, CardType
from app.services.scene_migration import lazy_migrate_to_hierarchy, needs_migration


def _by_position(card: Card):
    return (card.position, card.id)


def ordered_cards(db: Session, storyboard_id: int) -> List[Card]:
    """Each scene in order, followed by its shots and notes in order."""
    if needs_migration(db, storyboard_id):
        lazy_migrate_to_hierarchy(db, storyboard_id)

    cards = db.query(Card).filter(Card.storyboard_id == storyboard_id).all()
    scenes = sorted((c for c in cards if c.card_type == CardType.SCENE), key=_by_position)
    children: Dict[int, List[Card]] = defaultdict(list)
    for card in cards:
        if card.card_type != CardType.SCENE:
            children[card.parent_card_id].append(card)

    ordered = []
    for scene in scenes:
        ordered.append(scene)
        ordered.extend(sorted(children.pop(scene.id, []), key=_by_position))
    # Anything without a scene (a stray note, say) goes last rather than missing
    for strays in children.values():
        ordered.extend(sorted(strays, key=_by_position))
    return ordered


def story_index(db: Session, storyboard_id: int) -> Dict[int, int]:
    """Each card's place in story order, by card id."""
    return {card.id: index for index, card in enumerate(ordered_cards(db, storyboard_id))}
