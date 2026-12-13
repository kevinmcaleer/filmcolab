"""
The script against what was said in a cut (issue #441).

``GET /api/cuts/{id}/script-match`` compares the project's script with the
cut's transcript: each spoken line said, changed, dropped or moved, lines
added on the day, and where each scene starts. Owners and editors then
choose what to keep:

* ``POST /api/cuts/{id}/script-match/chapters`` places the chosen scenes'
  chapters where the match found them;
* ``POST /api/cuts/{id}/script-match/script`` makes the chosen changes to the
  script as one new version, keeping the old one in the script's history.

Both are made against the script the comparison was made with: if it has
changed since, they are refused, so nothing is written over.
"""
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.cut_chapters import ChapterResponse, chapters_response, find_marker
from app.api.cut_transcripts import ready_words
from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.models import CutSceneMarker, Storyboard, User, get_db
from app.services.cut_chapters import cut_chapters, project_scenes
from app.services.script_match import match_report, script_hash, updated_script
from app.services.script_sync import storyboard_markdown, write_script

router = APIRouter(tags=["script match"])


class MatchLine(BaseModel):
    line: int
    scene_id: Optional[int] = None
    text: str
    status: str
    said: str = ""
    seconds: Optional[float] = None


class MatchAdded(BaseModel):
    after_line: int
    text: str
    seconds: float


class MatchChapter(BaseModel):
    scene_id: int
    title: str
    seconds: float
    start_frame: Optional[int] = None
    current_frame: Optional[int] = None
    placed: bool = False
    moved: bool = False


class MatchChange(BaseModel):
    id: str
    kind: str
    line: int
    before: str = ""
    after: str = ""
    seconds: Optional[float] = None


class MatchResponse(BaseModel):
    script_hash: str
    can_edit: bool
    counts: Dict[str, int]
    lines: List[MatchLine]
    added: List[MatchAdded]
    moved_scenes: List[int]
    chapters: List[MatchChapter]
    changes: List[MatchChange]


class ChaptersChoice(BaseModel):
    script_hash: str
    scene_ids: List[int]


class ScriptChoice(BaseModel):
    script_hash: str
    change_ids: List[str]


class ScriptUpdated(BaseModel):
    changed: int
    scenes: int
    shots: int


def _storyboard(db: Session, cut) -> Storyboard:
    return db.get(Storyboard, cut.storyboard_id)


def build_report(db: Session, cut) -> Dict:
    words = ready_words(cut)
    storyboard = _storyboard(db, cut)
    scenes = [scene for scene, _ in project_scenes(db, storyboard.id)]
    report = match_report(storyboard_markdown(db, storyboard), words, scenes, cut)
    current = {chapter.card_id: chapter for chapter in cut_chapters(db, cut)}
    for chapter in report["chapters"]:
        now = current.get(chapter["scene_id"])
        if now is not None:
            chapter["current_frame"] = now.start_frame
            chapter["placed"] = now.placed
    return report


def same_script(db: Session, cut, wanted: str) -> str:
    markdown = storyboard_markdown(db, _storyboard(db, cut))
    if script_hash(markdown) != wanted:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="The script has changed since this comparison. Compare again.")
    return markdown


@router.get("/cuts/{cut_id}/script-match", response_model=MatchResponse)
async def get_script_match(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The script against the cut's transcript, with suggested chapters and script changes."""
    cut = await find_cut(cut_id, current_user, db)
    report = build_report(db, cut)
    try:
        await find_cut(cut_id, current_user, db, require_editor=True)
        can_edit = True
    except HTTPException:
        can_edit = False
    return MatchResponse(**report, can_edit=can_edit)


@router.post("/cuts/{cut_id}/script-match/chapters", response_model=List[ChapterResponse])
async def place_matched_chapters(cut_id: int, body: ChaptersChoice, current_user: User = Depends(get_current_user),
                                 db: Session = Depends(get_db)):
    """Start the chosen scenes where the comparison found them."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    same_script(db, cut, body.script_hash)
    found = {chapter["scene_id"]: chapter for chapter in build_report(db, cut)["chapters"]}
    last_frame = max(0, (cut.frame_count or 1) - 1)
    for scene_id in body.scene_ids:
        chapter = found.get(scene_id)
        if chapter is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                detail="That scene wasn't found in what was said.")
        marker = find_marker(db, cut.id, scene_id) or CutSceneMarker(cut_id=cut.id, card_id=scene_id, start_frame=0)
        marker.start_frame = min(chapter["start_frame"], last_frame)
        db.add(marker)
    db.commit()
    return chapters_response(db, cut)


@router.post("/cuts/{cut_id}/script-match/script", response_model=ScriptUpdated)
async def update_script_to_match(cut_id: int, body: ScriptChoice, current_user: User = Depends(get_current_user),
                                 db: Session = Depends(get_db)):
    """Make the chosen changes to the script, as one new version."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    markdown = same_script(db, cut, body.script_hash)
    if not body.change_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose at least one change.")
    updated = updated_script(markdown, ready_words(cut), body.change_ids)
    if updated == markdown:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Those changes are already in the script.")
    result = await write_script(db, cut.storyboard_id, updated, current_user, keep_version=True)
    return ScriptUpdated(changed=len(body.change_ids), scenes=result["scenes"], shots=result["shots"])
