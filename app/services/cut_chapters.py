"""
A project's scenes as chapters on a cut (issue #250).

Each scene of the cut's project becomes a chapter. A scene an editor has
placed (``CutSceneMarker``) starts where they put it. Any other scene's
start is estimated from the storyboard's plan: scenes run in order, each as
long as the timeline shows it (its own length or its shots' together,
whichever is longer), and the plan is stretched or squeezed to the cut's
length. Chapters are sorted by start, and each ends where the next begins.
"""
from dataclasses import dataclass
from typing import Dict, List

from sqlalchemy.orm import Session

from app.models import Card, CardType, Cut, CutSceneMarker

# As on the storyboard timeline (storyboard_detail.js)
DEFAULT_SCENE_SECONDS = 5
DEFAULT_SHOT_SECONDS = 3
SCENE_COLOURS = 8


@dataclass
class Chapter:
    card_id: int
    title: str
    colour: int
    start_frame: int
    end_frame: int
    placed: bool


def scene_seconds(scene: Card, shots: List[Card]) -> int:
    """How long the storyboard plans a scene to run."""
    shots_total = sum(shot.duration or DEFAULT_SHOT_SECONDS for shot in shots)
    return max(scene.duration or DEFAULT_SCENE_SECONDS, shots_total)


def project_scenes(db: Session, storyboard_id: int) -> List[tuple]:
    """The project's scenes in order, each with its planned seconds."""
    cards = db.query(Card).filter(Card.storyboard_id == storyboard_id).order_by(Card.position, Card.id).all()
    scenes = [card for card in cards if card.card_type == CardType.SCENE]
    shots_by_scene: Dict[int, List[Card]] = {scene.id: [] for scene in scenes}
    for card in cards:
        if card.card_type == CardType.SHOT and card.parent_card_id in shots_by_scene:
            shots_by_scene[card.parent_card_id].append(card)
    return [(scene, scene_seconds(scene, shots_by_scene[scene.id])) for scene in scenes]


def cut_chapters(db: Session, cut: Cut) -> List[Chapter]:
    """The cut's chapters, placed or estimated, in the order they come in the cut."""
    scenes = project_scenes(db, cut.storyboard_id)
    if not scenes:
        return []
    last_frame = max(0, (cut.frame_count or 1) - 1)
    total = sum(seconds for _, seconds in scenes)
    placed = {marker.card_id: marker.start_frame for marker in cut.scene_markers}

    chapters = []
    elapsed = 0
    for index, (scene, seconds) in enumerate(scenes):
        estimate = round(elapsed / total * (last_frame + 1)) if total else 0
        start = placed.get(scene.id, estimate)
        chapters.append(Chapter(
            card_id=scene.id,
            title=scene.title,
            colour=index % SCENE_COLOURS + 1,
            start_frame=min(max(0, start), last_frame),
            end_frame=last_frame,
            placed=scene.id in placed,
        ))
        elapsed += seconds

    order = {scene.id: index for index, (scene, _) in enumerate(scenes)}
    chapters.sort(key=lambda chapter: (chapter.start_frame, order[chapter.card_id]))
    for chapter, following in zip(chapters, chapters[1:]):
        chapter.end_frame = max(chapter.start_frame, following.start_frame - 1)
    return chapters
