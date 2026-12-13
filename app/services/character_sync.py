"""
Keep a project's characters in step with its script (issues #328 and #355).

On every script save, characters the script names are added (marked
from_script), and ones it added that it no longer names are removed. A
character someone created or edited by hand is never removed here. Names
found only in capitals that the owner deleted are not found again.
"""
import logging
from typing import Dict, List, Set

from sqlalchemy.orm import Session

from app.models import Character
from app.services.script_characters import character_key, find_characters

logger = logging.getLogger(__name__)


def character_keys(character: Character) -> Set[str]:
    """Every name a character answers to, in matching form."""
    names = [character.name, *(character.aliases or [])]
    return {key for key in (character_key(name) for name in names) if key}


def sync_characters(db: Session, storyboard, markdown: str) -> Dict[str, List[str]]:
    """Add and remove script characters; returns the names added and removed."""
    existing = db.query(Character).filter(Character.storyboard_id == storyboard.id).order_by(Character.id).all()
    known = [name for c in existing for name in [c.name, *(c.aliases or [])]]
    found = find_characters(markdown, storyboard.effective_writing_style == "film", known)
    by_key = {key: c for c in existing for key in character_keys(c)}
    dismissed = set(storyboard.dismissed_characters or [])

    added, removed = [], []
    for character in found:
        if character.key in by_key:
            continue
        if character.key in dismissed and not character.speaks:
            continue
        made = Character(storyboard_id=storyboard.id, user_id=storyboard.user_id,
                         name=character.name, from_script=True)
        db.add(made)
        by_key[character.key] = made
        added.append(character.name)

    found_keys = {character.key for character in found}
    for character in existing:
        if character.from_script and not (character_keys(character) & found_keys):
            db.delete(character)
            removed.append(character.name)

    if added or removed:
        db.commit()
        logger.info("Characters for storyboard %s: added %s, removed %s", storyboard.id, added, removed)
    return {"added": added, "removed": removed}
