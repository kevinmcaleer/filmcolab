"""
Gaps in the footage (issue #705, epic #674): what the video still needs filmed.

FilmColab holds the plan, so it can say what is missing, which editing tools
that only see the footage can't. The person's own AI model reads the plan
(scenes, beats and shots, with the clips the Final Cut panel filed under each
shot) and what was heard and seen in every clip, and lists the gaps:

- said but not shown: a line such as "then I solder the board" with nothing
  showing it;
- story pieces missing: a hook, an establishing shot, an ending or call to
  action, a beat of the story shape with nothing in it;
- jump cuts between takes that need a cutaway.

The editor ticks the gaps to keep. Each becomes a new shot, marked as a
pickup with the reason as its shoot note, so it shows on the Shoot page.
"""
import logging
from dataclasses import dataclass
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import Card, CardType, Storyboard, User
from app.services import ai_gateway
from app.services.footage_story import MAX_CLIPS, MAX_TITLE, _one_line, _short, clips_text
from app.services.scene_migration import get_hierarchical_cards, place_among_siblings
from app.services.script_sync import merge_card_changes
from app.services.story_beats import add_scene_beats

logger = logging.getLogger(__name__)

TASK = "footage_gaps"
MAX_GAPS = 20
MAX_WHY = 400
MAX_DIRECTION = 40
EXPECTED_OUTPUT_TOKENS = 1500
KINDS = ("not_shown", "story", "cutaway", "missing")
PICKUP = "pickup"

SCHEMA = {
    "type": "object",
    "properties": {
        "gaps": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": list(KINDS)},
                    "scene": {"type": "integer"},
                    "after_shot": {"type": "integer"},
                    "title": {"type": "string"},
                    "direction": {"type": "string"},
                    "why": {"type": "string"},
                },
                "required": ["kind", "scene", "after_shot", "title", "direction", "why"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["gaps"],
    "additionalProperties": False,
}

SYSTEM = """You are a story editor checking a YouTube video's footage against its plan, to say what still needs \
filming before the edit. You get the plan (numbered scenes with their story beats, and numbered shots, each with \
the clips filed under it), then every clip: its name, a one-line summary of what happens or is seen, and what is \
said with times in seconds (from on-device speech recognition, so expect misheard words).

List the gaps, most important first, at most 12. A gap is something the viewer would miss:
- not_shown: something said or planned that no clip shows, such as "then I solder the board" with no close-up \
of the soldering. Only when seeing it would help the viewer.
- story: a piece of the story with nothing to carry it: no hook in the opening seconds, no establishing shot of \
the place or the thing being made, no ending or call to action, or a story beat with no footage.
- cutaway: two takes that will be cut together from the same camera angle (a jump cut) and need a cutaway or \
B-roll to hide the cut.
- missing: a planned shot that has no footage at all.

For each gap: kind; scene, the number of the scene it belongs in; after_shot, the number of the shot within \
that scene it should follow (0 to open the scene); a short title for the shot to film (at most 6 words); \
direction, the kind of shot in capitals such as CLOSE UP, B-ROLL, TOP DOWN, WIDE or TALKING HEAD; why, one plain \
line saying what the viewer would miss without it.

Don't list a gap that footage already fills. Use only scene and shot numbers that exist. No exclamation marks \
and no emoji."""


@dataclass
class Gap:
    kind: str
    scene_id: int
    after_shot_id: Optional[int]
    title: str
    direction: str
    why: str

    def as_dict(self) -> dict:
        return {"kind": self.kind, "scene_id": self.scene_id, "after_shot_id": self.after_shot_id,
                "title": self.title, "direction": self.direction, "why": self.why}


@dataclass
class Gaps:
    gaps: List[Gap]
    model_label: str
    cost_microdollars: int


def plan_text(scenes: List[dict], footage: Dict[int, List[str]]) -> str:
    """The scenes and shots numbered like the Shoot page, each shot with the clips filed under it."""
    lines = []
    for scene_number, scene in enumerate(scenes, start=1):
        lines.append(f"Scene {scene_number}: {_short(scene.get('title'), 200) or 'Untitled'}")
        if scene.get("beats"):
            lines.append(f"  Beats: {', '.join(scene['beats'])}")
        notes = _short(scene.get("markdown_content"), 400)
        if notes:
            lines.append(f"  Notes: {notes}")
        for shot_number, shot in enumerate(scene.get("shots") or [], start=1):
            parts = [_short(shot.get("title"), 120) or "Untitled shot"]
            if shot.get("camera_direction"):
                parts.append(_short(shot["camera_direction"], 40))
            text = _short(shot.get("markdown_content") or shot.get("dialogue"), 300)
            if text:
                parts.append(text)
            clips = footage.get(shot["id"]) or []
            parts.append("Footage: " + (", ".join(_short(name, 80) for name in clips[:8]) if clips else "none"))
            lines.append(f"  Shot {scene_number}.{shot_number}: " + " | ".join(parts))
    return "\n".join(lines) if lines else "The project has no scenes yet."


def gaps_prompt(storyboard: Storyboard, scenes: List[dict], footage: Dict[int, List[str]], clips: List[dict]) -> str:
    return (f"The video: {_short(storyboard.title, 200)}\n\n"
            f"The plan:\n{plan_text(scenes, footage)}\n\n"
            f"The clips, in the order filmed:\n\n{clips_text(clips)}")


def gaps_from(data: dict, scenes: List[dict]) -> List[Gap]:
    """The model's gaps with scene and shot numbers turned into ids; anything out of range is dropped."""
    gaps = []
    for item in (data.get("gaps") or [])[:MAX_GAPS]:
        if not isinstance(item, dict) or item.get("kind") not in KINDS:
            continue
        try:
            scene_number, shot_number = int(item.get("scene")), int(item.get("after_shot") or 0)
        except (TypeError, ValueError):
            continue
        if not 1 <= scene_number <= len(scenes):
            continue
        scene = scenes[scene_number - 1]
        shots = scene.get("shots") or []
        if not 0 <= shot_number <= len(shots):
            continue
        title = _one_line(item.get("title"), MAX_TITLE)
        if not title:
            continue
        gaps.append(Gap(item["kind"], scene["id"], shots[shot_number - 1]["id"] if shot_number else None, title,
                        _one_line(item.get("direction"), MAX_DIRECTION).upper(), _short(item.get("why"), MAX_WHY)))
    return gaps


def _footage(shots: List[dict]) -> Dict[int, List[str]]:
    return {int(shot["card_id"]): [str(name) for name in shot.get("clips") or []] for shot in shots}


def plan_of(db: Session, storyboard: Storyboard) -> List[dict]:
    """The scenes and shots in order, each scene with the beats its script section names."""
    scenes = get_hierarchical_cards(db, storyboard.id)["scenes"]
    if storyboard.script_markdown:
        add_scene_beats(storyboard.script_markdown, scenes)
    return scenes


def _checked(clips: List[dict]) -> None:
    if not clips:
        raise ValueError("No clips to read.")
    if len(clips) > MAX_CLIPS:
        raise ValueError(f"At most {MAX_CLIPS} clips at a time.")


def estimate(db: Session, storyboard: Storyboard, user: User, clips: List[dict], shots: List[dict]) -> dict:
    """What a gap check is likely to cost on the caller's deep model. Raises ValueError and AiNotConnected."""
    _checked(clips)
    choice = ai_gateway.choice_for(db, user, "deep")
    scenes = plan_of(db, storyboard)
    cost = ai_gateway.estimate_microdollars(choice, SYSTEM, gaps_prompt(storyboard, scenes, _footage(shots), clips),
                                            EXPECTED_OUTPUT_TOKENS)
    return {"estimate_microdollars": cost, "model_label": ai_gateway.catalog.label_of(choice.provider, choice.model)}


async def find_gaps(db: Session, storyboard: Storyboard, user: User, clips: List[dict], shots: List[dict]) -> Gaps:
    """Ask the caller's model what is missing. Nothing is written. Raises ValueError and what the gateway raises."""
    _checked(clips)
    scenes = plan_of(db, storyboard)
    if not scenes:
        raise ValueError("The project has no scenes to check yet.")
    result = await ai_gateway.complete(db, user, TASK, SYSTEM, gaps_prompt(storyboard, scenes, _footage(shots), clips),
                                       SCHEMA, tier="deep", storyboard_id=storyboard.id)
    db.commit()   # the usage is kept whatever came back
    gaps = gaps_from(result.data, scenes)
    logger.info("Footage gaps for storyboard %s by user %s: %s found", storyboard.id, user.id, len(gaps))
    return Gaps(gaps, result.model_label, result.cost_microdollars)


def add_pickups(db: Session, storyboard: Storyboard, user: User, gaps: List[dict]) -> List[Card]:
    """
    Each kept gap as a new shot where it belongs, marked as a pickup with its
    reason as the shoot note, then written into the script. Gaps after the
    same shot keep their order. Raises ValueError for a scene or shot that is
    not in this project.
    """
    if not gaps:
        raise ValueError("Keep at least one gap.")
    cards = {card.id: card for card in db.query(Card).filter(Card.storyboard_id == storyboard.id).all()}
    added: List[Card] = []
    last_after: Dict[tuple, Card] = {}
    for gap in gaps:
        scene = cards.get(gap["scene_id"])
        if scene is None or scene.card_type != CardType.SCENE:
            raise ValueError("That scene is not in this project.")
        after = cards.get(gap.get("after_shot_id")) if gap.get("after_shot_id") else None
        if gap.get("after_shot_id") and (after is None or after.parent_card_id != scene.id):
            raise ValueError("That shot is not in this scene.")
        anchor = (scene.id, after.id if after else None)
        # The second gap after the same shot goes after the first
        after = last_after.get(anchor, after)
        card = Card(storyboard_id=storyboard.id, parent_card_id=scene.id, card_type=CardType.SHOT,
                    title=_one_line(gap.get("title"), MAX_TITLE) or "Pickup",
                    camera_direction=_one_line(gap.get("direction"), MAX_DIRECTION).upper() or None,
                    markdown_content=f"// Pickup: {_one_line(gap.get('why'), MAX_WHY)}" if gap.get("why") else "",
                    shot_status=PICKUP, shoot_note=_short(gap.get("why"), MAX_WHY) or None)
        place_among_siblings(db, card, (after.position + 1) if after else 1)
        db.add(card)
        db.flush()
        last_after[anchor] = card
        added.append(card)
    db.commit()
    merge_card_changes(db, storyboard.id, user.id)
    logger.info("%s pickup shots added to storyboard %s by user %s", len(added), storyboard.id, user.id)
    return added
