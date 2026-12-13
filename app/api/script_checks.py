"""
Script checks API (issue #457): review notes and fact checks on the script's
lines, and the impact score. Anyone with access reads them; editors and
owners (and their assistants) post and close findings and set the score.
Only a person can let a Revise verdict through.
"""
import logging
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import CollaborationRole, ScriptFinding, User, get_db
from app.services import script_checks as checks
from app.services.project_documents import writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["script checks"])

Kind = Literal["review", "fact_check"]


class FindingIn(BaseModel):
    quote: str = Field("", max_length=4000)
    finding: str = Field(..., min_length=1, max_length=8000)
    severity: Optional[Literal["high", "medium", "low"]] = None
    verdict: Optional[str] = Field(None, max_length=40)
    source: Optional[str] = Field(None, max_length=2000)
    suggestion: Optional[str] = Field(None, max_length=8000)


class FindingsIn(BaseModel):
    kind: Kind
    findings: List[FindingIn] = Field(..., max_length=300)
    replace_earlier: bool = True


class FindingChange(BaseModel):
    status: Literal["open", "accepted", "fixed", "dismissed"]
    reason: Optional[str] = Field(None, max_length=2000)


class Dimension(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    score: float
    weight: Optional[float] = None
    note: Optional[str] = Field(None, max_length=300)


class ScoreIn(BaseModel):
    verdict: Literal["ship", "revise"]
    overall: Optional[int] = Field(None, ge=0, le=100)
    dimensions: List[Dimension] = Field([], max_length=30)
    summary: Optional[str] = Field(None, max_length=8000)


def checks_response(db: Session, storyboard, can_edit: bool) -> dict:
    script = storyboard.script_markdown or ""
    findings = checks.findings_of(db, storyboard.id)
    scores = storyboard.impact_scores
    return {
        "findings": [checks.finding_dict(f, script) for f in findings],
        "counts": checks.counts(findings, script),
        "impact": checks.score_dict(scores[0] if scores else None),
        "impact_history": [checks.score_dict(score) for score in scores[1:20]],
        "can_edit": can_edit,
    }


def _finding(db: Session, storyboard_id: int, finding_id: int) -> ScriptFinding:
    finding = db.query(ScriptFinding).filter(ScriptFinding.id == finding_id,
                                             ScriptFinding.storyboard_id == storyboard_id).first()
    if not finding:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Finding not found")
    return finding


@router.get("/storyboards/{storyboard_id}/checks")
async def read_checks(storyboard_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Findings (newest pass first, each placed in the script or not), counts, and the impact score."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    role = get_storyboard_role(storyboard, current_user, db)
    return checks_response(db, storyboard, role != CollaborationRole.VIEWER)


@router.post("/storyboards/{storyboard_id}/findings", status_code=status.HTTP_201_CREATED)
async def post_findings(storyboard_id: int, body: FindingsIn, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """
    A pass of review notes or fact checks. Each quotes the script text it is
    about. With replace_earlier (the default), the open findings of earlier
    passes of the kind close: fixed if their text has gone, else replaced.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    writer, source = writer_of(current_user)
    added = checks.add_findings(db, storyboard, body.kind, [item.model_dump() for item in body.findings],
                                writer, source, body.replace_earlier)
    logger.info("%s %s findings on storyboard %s by %s", len(added), body.kind, storyboard_id, writer)
    return checks_response(db, storyboard, True)


@router.put("/storyboards/{storyboard_id}/findings/{finding_id}")
async def update_finding(storyboard_id: int, finding_id: int, body: FindingChange,
                         current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Accept (rewrite the line), mark fixed, dismiss with a reason, or reopen."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    finding = _finding(db, storyboard_id, finding_id)
    writer, _ = writer_of(current_user)
    checks.change_finding(db, storyboard, finding, body.status, body.reason, writer)
    return checks.finding_dict(finding, storyboard.script_markdown or "")


@router.put("/storyboards/{storyboard_id}/impact")
async def set_impact(storyboard_id: int, body: ScoreIn, current_user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    """A new impact score. Revise holds the Publish stage's agent steps; a later Ship lifts it."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    writer, source = writer_of(current_user)
    score = checks.set_score(db, storyboard, body.verdict, body.overall,
                             [item.model_dump() for item in body.dimensions], body.summary, writer, source)
    return checks.score_dict(score)


@router.post("/storyboards/{storyboard_id}/impact/clear")
async def clear_hold(storyboard_id: int, current_user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    """Let the Publish steps go ahead in spite of a Revise verdict (people only)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    score = checks.latest_score(db, storyboard_id)
    if score is None or score.verdict != "revise":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Nothing is holding Publish.")
    writer, source = writer_of(current_user)
    try:
        checks.clear_hold(db, score, writer, source)
    except checks.PeopleOnly:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Only a person can let a Revise verdict through.")
    return checks.score_dict(score)
