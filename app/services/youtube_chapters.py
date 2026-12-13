"""
YouTube chapters from the final cut (issue #439).

Each scene of the project is a chapter at the time it starts in the final
cut (``cut_chapters``). A chapter can carry its own name or be left out
(``Storyboard.chapter_edits``) without touching the script. The first chapter
always starts at 0:00, as YouTube needs, so a left-out opening scene joins
the chapter after it. The list is checked against YouTube's rules: at least
three chapters, each at least ten seconds long. Starts the editor never
placed are estimates and are flagged so they aren't published by mistake.
"""
from dataclasses import dataclass, field
from typing import Dict, List, Optional

from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models import Cut, Storyboard
from app.services.cut_chapters import cut_chapters

MIN_CHAPTERS = 3
MIN_CHAPTER_SECONDS = 10
MAX_TITLE_LENGTH = 100


@dataclass
class YouTubeChapter:
    card_id: int
    scene_title: str
    title: str
    start_seconds: int
    placed: bool
    skip: bool


@dataclass
class ChapterList:
    chapters: List[YouTubeChapter] = field(default_factory=list)
    text: str = ""
    problems: List[str] = field(default_factory=list)


def timestamp(seconds: int) -> str:
    """0:00, 12:05 or 1:02:03, as YouTube reads them in a description."""
    hours, rest = divmod(max(0, int(seconds)), 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def frame_seconds(cut: Cut, frame: int) -> int:
    """Whole seconds into the cut at a frame, rounded down so a chapter never starts late."""
    if cut.fps_num and cut.fps_den:
        return int(frame * cut.fps_den // cut.fps_num)
    if cut.duration_seconds and cut.frame_count:
        return int(frame * cut.duration_seconds // cut.frame_count)
    return 0


def edits_for(storyboard: Storyboard) -> Dict[str, dict]:
    return dict(storyboard.chapter_edits or {})


def chapter_problems(kept: List[YouTubeChapter], length_seconds: float) -> List[str]:
    """What YouTube would refuse, and estimates that shouldn't go out."""
    problems = []
    if len(kept) < MIN_CHAPTERS:
        problems.append(f"YouTube needs at least {MIN_CHAPTERS} chapters; this list has {len(kept)}.")
    ends = [chapter.start_seconds for chapter in kept[1:]] + [int(length_seconds)]
    short = [chapter.title for chapter, end in zip(kept, ends) if end - chapter.start_seconds < MIN_CHAPTER_SECONDS]
    if short:
        problems.append(f"Each chapter must be at least {MIN_CHAPTER_SECONDS} seconds long. Too short: "
                        + ", ".join(short) + ". Leave one out or move its start.")
    estimated = [chapter.title for index, chapter in enumerate(kept) if index and not chapter.placed]
    if estimated:
        problems.append("These start at estimated times: " + ", ".join(estimated)
                        + ". Mark them on the cut before you publish.")
    return problems


def youtube_chapters(db: Session, storyboard: Storyboard, cut: Cut) -> ChapterList:
    """The cut's scenes as YouTube chapters, with their text and any problems."""
    edits = edits_for(storyboard)
    chapters = []
    for chapter in cut_chapters(db, cut):
        edit = edits.get(str(chapter.card_id), {})
        chapters.append(YouTubeChapter(
            card_id=chapter.card_id,
            scene_title=chapter.title,
            title=(edit.get("title") or chapter.title).strip(),
            start_seconds=frame_seconds(cut, chapter.start_frame),
            placed=chapter.placed,
            skip=bool(edit.get("skip")),
        ))
    kept = [chapter for chapter in chapters if not chapter.skip]
    if kept:
        kept[0].start_seconds = 0
    length = cut.duration_seconds or frame_seconds(cut, cut.frame_count or 0)
    return ChapterList(
        chapters=chapters,
        text="\n".join(f"{timestamp(chapter.start_seconds)} {chapter.title}" for chapter in kept),
        problems=chapter_problems(kept, length) if chapters else [],
    )


def edit_chapter(db: Session, storyboard: Storyboard, card_id: int, title: Optional[str] = None,
                 skip: Optional[bool] = None) -> None:
    """Rename a chapter (an empty name goes back to the scene's) or leave it out."""
    edits = edits_for(storyboard)
    edit = dict(edits.get(str(card_id), {}))
    if title is not None:
        title = title.strip()[:MAX_TITLE_LENGTH]
        if title:
            edit["title"] = title
        else:
            edit.pop("title", None)
    if skip is not None:
        if skip:
            edit["skip"] = True
        else:
            edit.pop("skip", None)
    if edit:
        edits[str(card_id)] = edit
    else:
        edits.pop(str(card_id), None)
    storyboard.chapter_edits = edits or None
    flag_modified(storyboard, "chapter_edits")
    db.commit()
