"""
Script templates (issue #321): list the starting shapes for a new project,
save a project as one of your own, and remove your own.
"""
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.models import ScriptTemplate, User, get_db
from app.services import script_templates as st
from app.services.script_sync import storyboard_markdown

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/templates", tags=["templates"])


class TemplateSummary(BaseModel):
    key: str
    id: Optional[int] = None
    name: str
    description: Optional[str] = None
    mine: bool
    video_format: Optional[str] = None
    hook_style: Optional[str] = None
    target_seconds: Optional[int] = None


class TemplateList(BaseModel):
    templates: List[TemplateSummary]


class TemplateSave(BaseModel):
    storyboard_id: int
    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=255)

    @field_validator("name", "description", mode="before")
    @classmethod
    def trimmed(cls, value):
        return value.strip() if isinstance(value, str) else value


@router.get("", response_model=TemplateList)
async def list_templates(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """FilmColab's templates, then your own."""
    return {"templates": st.list_templates(db, current_user)}


@router.post("", response_model=TemplateSummary, status_code=status.HTTP_201_CREATED)
async def save_template(data: TemplateSave, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """Save a project's script and video fields as a template of your own."""
    from app.api.storyboards import get_user_storyboard

    if not data.name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Give the template a name")
    storyboard = await get_user_storyboard(data.storyboard_id, current_user, db, require_editor=True)
    if len(st.own_templates(db, current_user)) >= st.MAX_OWN_TEMPLATES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"You can keep {st.MAX_OWN_TEMPLATES} templates. Delete one to save another.")
    markdown = st.without_title(storyboard_markdown(db, storyboard))
    if not markdown.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="This project has no script yet, so there is nothing to save")
    template = ScriptTemplate(user_id=current_user.id, name=data.name, description=data.description or None,
                              markdown=markdown, video_format=storyboard.video_format,
                              hook_style=storyboard.hook_style, target_seconds=storyboard.target_seconds)
    db.add(template)
    db.commit()
    db.refresh(template)
    logger.info(f"Template {template.id} saved from storyboard {storyboard.id} by user {current_user.id}")
    return st.own_summary(template)


@router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_template(template_id: int, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """Remove one of your own templates. Projects started from it keep their script."""
    template = db.query(ScriptTemplate).filter(ScriptTemplate.id == template_id,
                                               ScriptTemplate.user_id == current_user.id).first()
    if not template:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
    db.delete(template)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
