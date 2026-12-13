"""
Ideas bank API (issue #453): your own ideas that are not projects yet. Only
you see them; an idea is shared with a project's collaborators once it
becomes that project (GET /storyboards/{id}/idea).
"""
import logging
from datetime import date, datetime
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboard_schemas import StoryboardCreate
from app.api.storyboards import create_storyboard, get_user_storyboard
from app.models import Idea, User, get_db
from app.services import ideas as bank
from app.services.creative_direction import change_direction
from app.services.project_documents import create_document, writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["ideas"])

IdeaStatus = Literal["draft", "open", "in_progress", "done", "dropped"]
Priority = Literal["high", "medium", "low"]


class IdeaFields(BaseModel):
    body: Optional[str] = None
    status: Optional[IdeaStatus] = None
    rating: Optional[int] = Field(None, ge=1, le=5)
    priority: Optional[Priority] = None
    rank: Optional[int] = None
    starred: Optional[bool] = None
    topics: Optional[List[str]] = None
    pillar: Optional[str] = Field(None, max_length=60)
    audience: Optional[str] = Field(None, max_length=200)
    difficulty: Optional[str] = Field(None, max_length=30)
    series: Optional[str] = Field(None, max_length=100)
    idea_date: Optional[date] = None
    planned_date: Optional[date] = None   # pencilled into a calendar slot (issue #459)


class IdeaCreate(IdeaFields):
    title: str = Field(..., min_length=1, max_length=200)


class IdeaUpdate(IdeaFields):
    title: Optional[str] = Field(None, min_length=1, max_length=200)


class IdeaResponse(BaseModel):
    id: int
    title: str
    body: str
    status: str
    rating: Optional[int] = None
    priority: Optional[str] = None
    rank: Optional[int] = None
    starred: bool
    topics: List[str]
    pillar: Optional[str] = None
    audience: Optional[str] = None
    difficulty: Optional[str] = None
    series: Optional[str] = None
    idea_date: Optional[date] = None
    planned_date: Optional[date] = None
    storyboard_id: Optional[int] = None
    project_title: Optional[str] = None
    created_at: datetime
    updated_at: datetime


def idea_response(idea: Idea) -> dict:
    return {
        **{name: getattr(idea, name) for name in (
            "id", "title", "body", "status", "rating", "priority", "rank", "starred", "pillar", "audience",
            "difficulty", "series", "idea_date", "planned_date", "storyboard_id", "created_at", "updated_at")},
        "body": idea.body or "", "starred": bool(idea.starred), "topics": list(idea.topics or []),
        "project_title": idea.storyboard.title if idea.storyboard else None,
        "updated_at": idea.updated_at or idea.created_at,
    }


def tidy(field: str, value):
    if field == "topics":
        seen, topics = set(), []
        for topic in value or []:
            topic = topic.strip().strip("#").strip()
            if topic and topic.lower() not in seen:
                seen.add(topic.lower())
                topics.append(topic)
        return topics
    if isinstance(value, str):
        return value.strip() or None
    return value


def get_own_idea(idea_id: int, user: User, db: Session) -> Idea:
    idea = db.query(Idea).filter(Idea.id == idea_id, Idea.user_id == user.id).first()
    if not idea:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Idea not found")
    return idea


@router.get("/ideas")
async def list_ideas(view: Literal["best", "open", "drafts", "done", "all"] = "all",
                     sort: Literal["rating", "priority", "date", "rank"] = "rating",
                     topic: Optional[str] = None, series: Optional[str] = None,
                     q: Optional[str] = Query(None, max_length=200),
                     current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Your ideas in one view (best: rated 4 or more and not done), sorted, with counts per view and the filters."""
    everything = db.query(Idea).filter(Idea.user_id == current_user.id).all()
    chosen = bank.list_ideas(db, current_user.id, view, sort, topic, series, q)
    return {"ideas": [idea_response(idea) for idea in chosen], "counts": bank.counts(everything),
            **bank.facets(everything)}


@router.post("/ideas", response_model=IdeaResponse, status_code=status.HTTP_201_CREATED)
async def add_idea(body: IdeaCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Add an idea. A title alone makes a draft: the quick add from any page."""
    values = {name: tidy(name, getattr(body, name)) for name in body.model_fields_set}
    idea = Idea(user_id=current_user.id, **{"status": "draft", "body": "", **values})
    idea.title = body.title.strip()
    idea.body = idea.body or ""
    idea.starred = bool(idea.starred)
    db.add(idea)
    db.commit()
    db.refresh(idea)
    return idea_response(idea)


@router.get("/ideas/{idea_id}", response_model=IdeaResponse)
async def read_idea(idea_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return idea_response(get_own_idea(idea_id, current_user, db))


@router.put("/ideas/{idea_id}", response_model=IdeaResponse)
async def update_idea(idea_id: int, body: IdeaUpdate, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Change an idea; fields left out are kept, and null clears one."""
    idea = get_own_idea(idea_id, current_user, db)
    for name in body.model_fields_set:
        value = tidy(name, getattr(body, name))
        if name == "title" and not value:
            continue
        if name == "body":
            value = value or ""
        if name == "starred":
            value = bool(value)
        if name == "status" and value is None:
            continue
        setattr(idea, name, value)
    db.commit()
    db.refresh(idea)
    return idea_response(idea)


@router.delete("/ideas/{idea_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_idea(idea_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(get_own_idea(idea_id, current_user, db))
    db.commit()


@router.post("/ideas/{idea_id}/start", status_code=status.HTTP_201_CREATED)
async def start_project(idea_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Start a project from an idea: it begins in Develop with the idea's title,
    series and topics (as tags), its text as a note, its pillar and audience in
    the creative direction, and the idea is marked in progress.
    """
    idea = get_own_idea(idea_id, current_user, db)
    if idea.storyboard_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail=f"This idea is already a project: {idea.storyboard.title}.")
    storyboard = await create_storyboard(StoryboardCreate(
        title=idea.title, description=bank.project_description(idea), stage="develop", series=idea.series,
        tags=list(idea.topics or []) or None), current_user=current_user, db=db)
    writer, source = writer_of(current_user)
    if idea.body and idea.body.strip():
        create_document(db, storyboard, "note", "Idea", idea.body, writer, source, current_user.id)
    direction = {name: getattr(idea, name) for name in ("pillar", "audience") if getattr(idea, name)}
    if direction:
        change_direction(db, storyboard, direction, writer, source)
    idea.storyboard_id = storyboard.id
    idea.status = "in_progress"
    db.commit()
    db.refresh(idea)
    logger.info(f"Idea {idea.id} became project {storyboard.id}")
    return {"storyboard_id": storyboard.id, "idea": idea_response(idea)}


@router.get("/storyboards/{storyboard_id}/idea", response_model=IdeaResponse)
async def project_idea(storyboard_id: int, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """The idea a project came from, for anyone who can open the project."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    idea = db.query(Idea).filter(Idea.storyboard_id == storyboard.id).first()
    if not idea:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This project didn't start from an idea.")
    return idea_response(idea)
