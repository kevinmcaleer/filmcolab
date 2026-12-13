"""
The final cut (issue #438): one cut per project marked as the finished video,
and how its real length compares with the plan.

The plan is the project's target length (#196) and each scene's planned
time, worked out as the storyboard timeline does (``cut_chapters``). The real
times come from the final cut's chapters: a scene an editor placed starts
where they put it, any other is estimated and marked as such. The spoken
words of the shots, over the real length, give a measured speaking speed the
person can take as their words a minute (#326).
"""
from dataclasses import dataclass, field
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import Card, CardType, Cut, CutStatus, Storyboard
from app.services.cut_chapters import cut_chapters, project_scenes
from app.services.youtube_chapters import YouTubeChapter, youtube_chapters

# The speeds the account page accepts (UserUpdate.words_per_minute)
MIN_WORDS_PER_MINUTE = 60
MAX_WORDS_PER_MINUTE = 300
# A measured speed this close to the current one isn't worth offering
WORDS_PER_MINUTE_MARGIN = 5


@dataclass
class SectionLength:
    card_id: int
    title: str
    colour: int
    planned_seconds: int
    real_seconds: float
    placed: bool


@dataclass
class FinalCutReport:
    cut_id: int
    title: str
    real_seconds: float
    target_seconds: Optional[int]
    planned_seconds: int
    words: int
    measured_words_per_minute: Optional[int]
    words_per_minute: int
    suggest_words_per_minute: Optional[int]
    all_placed: bool
    sections: List[SectionLength] = field(default_factory=list)
    # YouTube chapters from the cut (#439)
    chapters: List[YouTubeChapter] = field(default_factory=list)
    chapters_text: str = ""
    chapter_problems: List[str] = field(default_factory=list)
    can_edit: bool = False


def final_cut(db: Session, storyboard_id: int) -> Optional[Cut]:
    """The project's final cut, if one is marked."""
    return db.query(Cut).filter(Cut.storyboard_id == storyboard_id, Cut.is_final.is_(True)).order_by(Cut.id.desc()).first()


def set_final(db: Session, cut: Cut, final: bool) -> Cut:
    """Mark a cut as the final one (unmarking any other in its project), or unmark it."""
    if final:
        db.query(Cut).filter(Cut.storyboard_id == cut.storyboard_id, Cut.id != cut.id, Cut.is_final.is_(True)) \
            .update({Cut.is_final: False}, synchronize_session="fetch")
    cut.is_final = final
    db.commit()
    db.refresh(cut)
    return cut


def can_be_final(cut: Cut) -> bool:
    """Only a cut that finished processing has a length to compare."""
    return cut.status == CutStatus.READY and bool(cut.frame_count)


def frames_to_seconds(cut: Cut, frames: int) -> float:
    """Seconds that a number of the cut's frames lasts."""
    if cut.fps_num and cut.fps_den:
        return frames * cut.fps_den / cut.fps_num
    if cut.duration_seconds and cut.frame_count:
        return frames * cut.duration_seconds / cut.frame_count
    return 0.0


def cut_seconds(cut: Cut) -> float:
    """The cut's running time."""
    if cut.duration_seconds:
        return float(cut.duration_seconds)
    return frames_to_seconds(cut, cut.frame_count or 0)


def count_spoken_words(text: Optional[str]) -> int:
    """Words that are said, leaving out ``//`` comment lines (as script_stats.js counts them)."""
    lines = [line for line in (text or "").split("\n") if not line.strip().startswith("//")]
    return len(" ".join(lines).split())


def spoken_words(db: Session, storyboard_id: int) -> int:
    """All the spoken words of the project's shots."""
    shots = db.query(Card.markdown_content).filter(Card.storyboard_id == storyboard_id, Card.card_type == CardType.SHOT).all()
    return sum(count_spoken_words(content) for (content,) in shots)


def suggested_speed(measured: Optional[int], current: int) -> Optional[int]:
    """The measured speed, when it is one the account takes and differs enough to matter."""
    if measured is None or not MIN_WORDS_PER_MINUTE <= measured <= MAX_WORDS_PER_MINUTE:
        return None
    return measured if abs(measured - current) >= WORDS_PER_MINUTE_MARGIN else None


def final_cut_report(db: Session, storyboard: Storyboard, words_per_minute: int,
                     can_edit: bool = False) -> Optional[FinalCutReport]:
    """Planned against real length for the project's final cut, or None when no cut is final."""
    cut = final_cut(db, storyboard.id)
    if cut is None:
        return None
    planned = {scene.id: seconds for scene, seconds in project_scenes(db, storyboard.id)}
    chapters = {chapter.card_id: chapter for chapter in cut_chapters(db, cut)}
    sections = []
    for scene_id, seconds in planned.items():
        chapter = chapters.get(scene_id)
        if chapter is None:
            continue
        frames = chapter.end_frame - chapter.start_frame + 1
        sections.append(SectionLength(
            card_id=scene_id, title=chapter.title, colour=chapter.colour, planned_seconds=seconds,
            real_seconds=round(frames_to_seconds(cut, frames), 2), placed=chapter.placed,
        ))

    real = round(cut_seconds(cut), 2)
    words = spoken_words(db, storyboard.id)
    measured = round(words * 60 / real) if words and real else None
    chapters = youtube_chapters(db, storyboard, cut)
    return FinalCutReport(
        cut_id=cut.id,
        title=cut.title,
        real_seconds=real,
        target_seconds=storyboard.target_seconds,
        planned_seconds=sum(planned.values()),
        words=words,
        measured_words_per_minute=measured,
        words_per_minute=words_per_minute,
        suggest_words_per_minute=suggested_speed(measured, words_per_minute),
        all_placed=bool(sections) and all(section.placed for section in sections),
        sections=sections,
        chapters=chapters.chapters,
        chapters_text=chapters.text,
        chapter_problems=chapters.problems,
        can_edit=can_edit,
    )


def final_cut_seconds(db: Session, storyboard_id: int) -> Optional[int]:
    """The finished length in whole seconds, for the performance dashboard (#205)."""
    cut = final_cut(db, storyboard_id)
    seconds = cut_seconds(cut) if cut else 0
    return round(seconds) if seconds else None
