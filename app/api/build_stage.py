"""
Build stage API (issue #460): what the build needs for the video against
what would be nice to have. The Build page also reads the steps, the parts
and links list (#327) and the Build log document.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import BuildItem, CollaborationRole, User, get_db
from app.services import build_stage as build

router = APIRouter(tags=["build stage"])


class ItemIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=300)
    needed: bool = True


class ItemChange(BaseModel):
    text: Optional[str] = Field(None, max_length=300)
    needed: Optional[bool] = None
    done: Optional[bool] = None


def _answer(db: Session, storyboard, can_edit: bool) -> dict:
    items = [build.item_dict(item) for item in build.items_of(db, storyboard.id)]
    return {"items": items, "has_build_stage": storyboard.has_build_stage, "needed_left": build.needed_left(db, storyboard.id),
            "can_edit": can_edit}


def _item(db: Session, storyboard_id: int, item_id: int) -> BuildItem:
    item = db.query(BuildItem).filter(BuildItem.id == item_id, BuildItem.storyboard_id == storyboard_id).first()
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    return item


@router.get("/storyboards/{storyboard_id}/build")
async def read_build(storyboard_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """What the video needs from the build, then what would be nice to have."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return _answer(db, storyboard, get_storyboard_role(storyboard, current_user, db) != CollaborationRole.VIEWER)


@router.post("/storyboards/{storyboard_id}/build/items", status_code=status.HTTP_201_CREATED)
async def add_item(storyboard_id: int, body: ItemIn, current_user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if not body.text.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Say what it is first")
    build.add_item(db, storyboard, body.text, body.needed)
    return _answer(db, storyboard, True)


@router.put("/storyboards/{storyboard_id}/build/items/{item_id}")
async def change_item(storyboard_id: int, item_id: int, body: ItemChange, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Tick it, move it between needed and nice to have, or reword it."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    build.change_item(_item(db, storyboard_id, item_id), body.text, body.needed, body.done)
    db.commit()
    return _answer(db, storyboard, True)


@router.delete("/storyboards/{storyboard_id}/build/items/{item_id}")
async def delete_item(storyboard_id: int, item_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    db.delete(_item(db, storyboard_id, item_id))
    db.commit()
    return _answer(db, storyboard, True)
