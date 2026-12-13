"""
Frames from a cut (issue #443): put the picture at the playhead on the shot it
falls in, fill every shot that has no picture of its own, or download a frame
as a starting point for the YouTube thumbnail.

Frames are cut by ffmpeg from the uploaded source at full size, never from
the web copy. The shot under a frame comes from the cut's scene chapters
(``cut_chapters``): a scene's time is shared between its shots in proportion
to their planned lengths, since the cut only knows where scenes start.
"""
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import Card, CardType, Cut
from app.services.card_pictures import PictureError, prepare_picture, store_picture
from app.services.cut_chapters import DEFAULT_SHOT_SECONDS, cut_chapters
from app.services.media_storage import get_storage, work_dir
from config.settings import settings

FRAME_QUALITY = "2"
# Shots filled in one go (each is an ffmpeg run)
MAX_FILL = 60


class FrameError(Exception):
    """A frame couldn't be taken; the message is for the person."""


@dataclass
class ShotSpan:
    card_id: int
    title: str
    scene_title: str
    start_frame: int
    end_frame: int
    placed: bool
    has_picture: bool

    @property
    def middle_frame(self) -> int:
        return (self.start_frame + self.end_frame) // 2


def frame_command(source: str, target: Path, at_seconds: float) -> list:
    """ffmpeg arguments for one full-size JPEG at a time in the source."""
    return [
        settings.FFMPEG_PATH, "-y", "-v", "error", "-ss", f"{at_seconds:.3f}", "-i", source,
        "-frames:v", "1", "-q:v", FRAME_QUALITY, str(target),
    ]


def source_input(cut: Cut) -> str:
    """Where ffmpeg reads the source: a local file, or a short-lived link to the bucket."""
    if not cut.source_key:
        raise FrameError("This cut's original file isn't stored, so frames can't be taken from it.")
    storage = get_storage()
    path = storage.local_path(cut.source_key)
    if path is not None:
        return str(path)
    # A bucket gives a short-lived link; a local file that has gone gives nothing
    url = storage.url(cut.source_key, 600)
    if not url:
        raise FrameError("This cut's original file is missing.")
    return url  # pragma: no cover - needs a bucket


def frame_seconds(cut: Cut, frame: int) -> float:
    if cut.fps_num and cut.fps_den:
        return frame * cut.fps_den / cut.fps_num
    if cut.duration_seconds and cut.frame_count:
        return frame * cut.duration_seconds / cut.frame_count
    return 0.0


def grab_frame(cut: Cut, frame: int) -> bytes:
    """A JPEG of one frame of the cut, from the source at full size."""
    if cut.frame_count and not 0 <= frame < cut.frame_count:
        raise FrameError("That frame is outside the cut.")
    target = Path(work_dir()) / f"frame-{uuid.uuid4().hex}.jpg"
    try:
        subprocess.run(frame_command(source_input(cut), target, frame_seconds(cut, frame)),
                       check=True, capture_output=True, timeout=120)
        data = target.read_bytes() if target.exists() else b""
    except (subprocess.SubprocessError, OSError) as exc:
        raise FrameError("ffmpeg couldn't take that frame.") from exc
    finally:
        target.unlink(missing_ok=True)
    if not data:
        raise FrameError("ffmpeg couldn't take that frame.")
    return data


def shot_spans(db: Session, cut: Cut) -> List[ShotSpan]:
    """Every shot with the frames it covers in the cut, scene by scene."""
    shots: Dict[int, List[Card]] = {}
    for card in db.query(Card).filter(Card.storyboard_id == cut.storyboard_id, Card.card_type == CardType.SHOT) \
            .order_by(Card.position, Card.id):
        shots.setdefault(card.parent_card_id, []).append(card)
    spans = []
    for chapter in cut_chapters(db, cut):
        scene_shots = shots.get(chapter.card_id, [])
        lengths = [shot.duration or DEFAULT_SHOT_SECONDS for shot in scene_shots]
        total = sum(lengths)
        frames = chapter.end_frame - chapter.start_frame + 1
        start, elapsed = chapter.start_frame, 0
        for shot, length in zip(scene_shots, lengths):
            elapsed += length
            end = chapter.start_frame + round(frames * elapsed / total) - 1
            end = max(start, min(end, chapter.end_frame))
            spans.append(ShotSpan(card_id=shot.id, title=shot.title, scene_title=chapter.title, start_frame=start,
                                  end_frame=end, placed=chapter.placed, has_picture=bool(shot.picture_key)))
            start = min(end + 1, chapter.end_frame)
    return spans


def shot_at(db: Session, cut: Cut, frame: int) -> Optional[ShotSpan]:
    """The shot a frame of the cut falls in, if any."""
    for span in shot_spans(db, cut):
        if span.start_frame <= frame <= span.end_frame:
            return span
    return None


def fill_plan(db: Session, cut: Cut) -> List[ShotSpan]:
    """Shots in placed scenes that have no picture of their own, each to get its middle frame."""
    return [span for span in shot_spans(db, cut) if span.placed and not span.has_picture][:MAX_FILL]


def put_frame_on_shot(db: Session, cut: Cut, card: Card, frame: int) -> None:
    """Take a frame and make it the shot's own picture (#329). Commit is the caller's."""
    picture = prepare_picture(grab_frame(cut, frame))
    store_picture(card, picture)


def fill_shots(db: Session, cut: Cut, card_ids: Optional[List[int]] = None) -> Tuple[List[int], List[int]]:
    """Fill shots from the plan (only those asked for, if given). Returns (filled, failed) card ids."""
    wanted = set(card_ids) if card_ids is not None else None
    filled, failed = [], []
    for span in fill_plan(db, cut):
        if wanted is not None and span.card_id not in wanted:
            continue
        card = db.get(Card, span.card_id)
        if card is None or card.picture_key:  # pragma: no cover - changed under us
            continue
        try:
            put_frame_on_shot(db, cut, card, span.middle_frame)
            filled.append(card.id)
        except (FrameError, PictureError):  # carry on with the rest
            failed.append(card.id)
    db.commit()
    return filled, failed
