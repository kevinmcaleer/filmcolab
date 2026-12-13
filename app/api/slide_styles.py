"""
Slide styles (epic #451, issue #447): a person's transitions and builds for a
whole deck, which built-in or own style is their default, and the style a
project's slides use.
"""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.models import SlideStyle, User, get_db
from app.services import slide_styles as styles

router = APIRouter(prefix="/slide-styles", tags=["slides"])

TransitionEffect = Literal["dissolve", "wipe", "push", "magic move"]
BuildEffect = Literal["dissolve", "wipe", "move in", "fade and move"]
Direction = Optional[Literal["from left", "from right", "from top", "from bottom"]]
Start = Literal["on click", "after previous", "with previous"]


class TransitionSetting(BaseModel):
    effect: TransitionEffect
    duration: float = Field(1.0, gt=0, le=20)
    direction: Direction = None


class BuildSetting(BaseModel):
    effect: BuildEffect
    duration: float = Field(1.0, gt=0, le=20)
    start: Start = "on click"
    delay: float = Field(0.0, ge=0, le=60)
    direction: Direction = None


class BodyBuildSetting(BuildSetting):
    delivery: Literal["all at once", "by bullet"] = "all at once"


class StyleSettings(BaseModel):
    transition: Optional[TransitionSetting] = None
    title_build: Optional[BuildSetting] = None
    subtitle_build: Optional[BuildSetting] = None
    body_build: Optional[BodyBuildSetting] = None
    image_build: Optional[BuildSetting] = None


class StyleWrite(BaseModel):
    name: str = Field(..., max_length=80)
    settings: StyleSettings

    @field_validator("name")
    @classmethod
    def has_a_name(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("Give the style a name")
        return value


class StyleRead(BaseModel):
    ref: str
    name: str
    builtin: bool
    settings: dict


class StyleList(BaseModel):
    styles: list[StyleRead]
    default_ref: str


class DefaultWrite(BaseModel):
    ref: str = Field(..., max_length=40)


def own_or_404(db: Session, user: User, style_id: int) -> SlideStyle:
    style = styles.own_style(db, user.id, f"style:{style_id}")
    if style is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That slide style isn't yours or has gone.")
    return style


def read(style: SlideStyle) -> dict:
    return {"ref": styles.style_ref(style), "name": style.name, "builtin": False, "settings": style.settings}


@router.get("", response_model=StyleList)
async def list_styles(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The built-in styles and the person's own, with their default."""
    return {"styles": styles.styles_for(db, current_user), "default_ref": styles.default_ref(current_user)}


@router.post("", response_model=StyleRead, status_code=status.HTTP_201_CREATED)
async def create_style(body: StyleWrite, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    style = SlideStyle(user_id=current_user.id, name=body.name, settings=body.settings.model_dump())
    db.add(style)
    db.commit()
    return read(style)


@router.put("/default", response_model=StyleList)
async def set_default(body: DefaultWrite, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The style decks use until a project picks one."""
    if not styles.usable_by(db, body.ref, current_user, current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That slide style isn't yours or has gone.")
    current_user.default_slide_style = body.ref
    db.commit()
    return await list_styles(current_user, db)


@router.put("/{style_id}", response_model=StyleRead)
async def update_style(style_id: int, body: StyleWrite, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    style = own_or_404(db, current_user, style_id)
    style.name = body.name
    style.settings = body.settings.model_dump()
    db.commit()
    return read(style)


@router.delete("/{style_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_style(style_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Delete a style. Decks and the default that used it go back to the default and the first built-in."""
    from app.models import SlideDeck
    style = own_or_404(db, current_user, style_id)
    ref = styles.style_ref(style)
    db.query(SlideDeck).filter(SlideDeck.style_ref == ref).update({SlideDeck.style_ref: None})
    if current_user.default_slide_style == ref:
        current_user.default_slide_style = None
    db.delete(style)
    db.commit()
