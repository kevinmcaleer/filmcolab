"""
Publish pack API (issue #458): the blog post, description, social posts and
newsletter with their state, the required mentions checked against them,
and the blog post downloaded as a Jekyll draft.
"""
import logging
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import CollaborationRole, PublishRequirement, User, get_db
from app.services import publish_pack as pp
from app.services.creative_direction import direction_of
from app.services.project_documents import document_of_kind, writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["publish pack"])

Place = Literal["description", "blog_post", "social_posts", "newsletter"]


class RequirementIn(BaseModel):
    mention: str = Field(..., min_length=1, max_length=300)
    places: List[Place] = Field(default_factory=lambda: list(pp.CHECKED_KINDS), min_length=1)
    note: Optional[str] = Field(None, max_length=2000)


@router.get("/storyboards/{storyboard_id}/publish-pack")
async def read_pack(storyboard_id: int, current_user: User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    """The pack in pipeline order and each required mention, met or missing in each place."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    role = get_storyboard_role(storyboard, current_user, db)
    return {**pp.pack(db, storyboard), "can_edit": role != CollaborationRole.VIEWER}


@router.post("/storyboards/{storyboard_id}/publish-requirements", status_code=status.HTTP_201_CREATED)
async def add_requirement(storyboard_id: int, body: RequirementIn, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """A product name, link or phrase that must appear in the pack."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    writer, _ = writer_of(current_user)
    db.add(PublishRequirement(storyboard_id=storyboard.id, mention=body.mention.strip(),
                              places=list(dict.fromkeys(body.places)), note=(body.note or "").strip() or None,
                              added_by=writer))
    db.commit()
    db.refresh(storyboard)
    return pp.pack(db, storyboard)


@router.delete("/storyboards/{storyboard_id}/publish-requirements/{requirement_id}")
async def remove_requirement(storyboard_id: int, requirement_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    requirement = db.query(PublishRequirement).filter(PublishRequirement.id == requirement_id,
                                                      PublishRequirement.storyboard_id == storyboard_id).first()
    if not requirement:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Required mention not found")
    db.delete(requirement)
    db.commit()
    db.refresh(storyboard)
    return pp.pack(db, storyboard)


@router.get("/storyboards/{storyboard_id}/blog-post.md")
async def download_blog_post(storyboard_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """The blog post as a Jekyll draft (front matter with title, date, tags, cover, video; published: false)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    document = document_of_kind(db, storyboard.id, "blog_post")
    if not document or not (document.markdown or "").strip():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This project has no blog post yet")
    direction = direction_of(db, storyboard)
    title = direction.working_title if direction and "working_title" in (direction.locked or []) else None
    name, text = pp.jekyll_post(db, storyboard, document, title)
    return Response(text, media_type="text/markdown; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})
