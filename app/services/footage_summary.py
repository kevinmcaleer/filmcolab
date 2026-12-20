"""
Footage coverage for a project (issue #615): what the Final Cut panel's
Footage tab found, kept as numbers and read back scene by scene for the
Edit page, the edit checklist and MCP.
"""
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import Card, CardType, FootageSummary, Storyboard

COVERAGES = ("covered", "partly", "not_found")
# A shot left out of the edit needs no footage
NEEDS_NO_FOOTAGE = ("cut",)


def store(db: Session, storyboard: Storyboard, user_id: Optional[int], totals: dict, shots: List[dict]) -> FootageSummary:
    """Replace the project's summary. Shots that are not this project's are dropped."""
    own = {row.id for row in db.query(Card.id).filter(Card.storyboard_id == storyboard.id,
                                                      Card.card_type == CardType.SHOT)}
    kept = {}
    for shot in shots:
        if shot["card_id"] in own:
            kept[shot["card_id"]] = {"card_id": shot["card_id"], "coverage": shot["coverage"],
                                     "takes": shot["takes"], "keeper_seconds": round(shot["keeper_seconds"], 2)}
    row = db.query(FootageSummary).filter(FootageSummary.storyboard_id == storyboard.id).first()
    if row is None:
        row = FootageSummary(storyboard_id=storyboard.id)
        db.add(row)
    row.clip_count = totals["clip_count"]
    row.unsorted_count = totals["unsorted_count"]
    row.filmed_seconds = round(totals["filmed_seconds"], 2)
    row.keeper_seconds = round(totals["keeper_seconds"], 2)
    row.shots = list(kept.values())
    row.user_id = user_id
    db.commit()
    db.refresh(row)
    return row


def summary_of(db: Session, storyboard_id: int) -> Optional[FootageSummary]:
    return db.query(FootageSummary).filter(FootageSummary.storyboard_id == storyboard_id).first()


def scenes_with_coverage(db: Session, storyboard_id: int, row: FootageSummary) -> List[dict]:
    """
    Each scene with its shots' coverage, in script order. A shot added since
    the panel last sent has no coverage yet and is left out, as is a shot cut
    from the edit.
    """
    found = {shot["card_id"]: shot for shot in (row.shots or [])}
    cards = db.query(Card).filter(Card.storyboard_id == storyboard_id).order_by(Card.position, Card.id).all()
    scenes = {card.id: {"card_id": card.id, "title": card.title, "covered": 0, "partly": 0, "not_found": 0,
                        "takes": 0, "keeper_seconds": 0.0, "shots": []}
              for card in cards if card.card_type == CardType.SCENE}
    for card in cards:
        shot = found.get(card.id)
        scene = scenes.get(card.parent_card_id)
        if card.card_type != CardType.SHOT or shot is None or scene is None or card.shot_status in NEEDS_NO_FOOTAGE:
            continue
        scene[shot["coverage"]] += 1
        scene["takes"] += shot["takes"]
        scene["keeper_seconds"] = round(scene["keeper_seconds"] + shot["keeper_seconds"], 2)
        scene["shots"].append({"card_id": card.id, "title": card.title or "Untitled shot",
                               "coverage": shot["coverage"], "takes": shot["takes"],
                               "keeper_seconds": shot["keeper_seconds"]})
    return [scene for scene in scenes.values() if scene["shots"]]


def as_response(db: Session, storyboard_id: int) -> dict:
    row = summary_of(db, storyboard_id)
    if row is None:
        return {"has_summary": False, "clip_count": 0, "unsorted_count": 0, "filmed_seconds": 0, "keeper_seconds": 0,
                "covered": 0, "partly": 0, "not_found": 0, "updated_at": None, "scenes": []}
    scenes = scenes_with_coverage(db, storyboard_id, row)
    return {"has_summary": True, "clip_count": row.clip_count, "unsorted_count": row.unsorted_count,
            "filmed_seconds": row.filmed_seconds, "keeper_seconds": row.keeper_seconds,
            "covered": sum(scene["covered"] for scene in scenes),
            "partly": sum(scene["partly"] for scene in scenes),
            "not_found": sum(scene["not_found"] for scene in scenes),
            "updated_at": row.updated_at, "scenes": scenes}


def shots_not_found(db: Session, storyboard_id: int) -> List[dict]:
    """The shots the panel found no footage for, in script order, each with its scene's title."""
    row = summary_of(db, storyboard_id)
    if row is None:
        return []
    missing = []
    for scene in scenes_with_coverage(db, storyboard_id, row):
        for shot in scene["shots"]:
            if shot["coverage"] == "not_found":
                missing.append({"card_id": shot["card_id"], "title": shot["title"], "scene": scene["title"]})
    return missing
