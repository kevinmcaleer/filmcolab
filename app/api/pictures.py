"""
Your own picture on a shot (issue #329): upload, remove and show.

Editors put a picture on a card by pasting, dropping or choosing a file;
anyone who can see the project sees it through the signed link the card
carries (see app/services/card_pictures.py).
"""
import logging

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.api.card_schemas import CardResponse
from app.api.cards import get_storyboard_with_access
from app.api.dependencies import get_current_user
from app.models import Card, User, get_db
from app.services.card_pictures import (
    MAX_UPLOAD_BYTES, PictureError, forget_picture, is_picture_key, picture_link_opens,
    prepare_picture, store_picture,
)
from app.services.media_storage import get_storage
from app.services.websocket_manager import manager as ws_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["pictures"])


async def _editable_card(storyboard_id: int, card_id: int, user: User, db: Session) -> Card:
    await get_storyboard_with_access(storyboard_id, user, db, require_editor=True)
    card = db.query(Card).filter(Card.id == card_id, Card.storyboard_id == storyboard_id).first()
    if not card:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Card not found")
    return card


async def _tell_others(card: Card, user: User) -> CardResponse:
    response = CardResponse.model_validate(card)
    await ws_manager.broadcast_card_updated(card.storyboard_id, response.model_dump(mode="json"), user.id)
    return response


@router.put("/storyboards/{storyboard_id}/cards/{card_id}/picture", response_model=CardResponse)
async def put_card_picture(
    storyboard_id: int,
    card_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Put your own picture on a card in place of the drawn thumbnail."""
    card = await _editable_card(storyboard_id, card_id, current_user, db)
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    try:
        picture = prepare_picture(data)
    except PictureError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    store_picture(card, picture)
    db.commit()
    db.refresh(card)
    logger.info("Picture added to card %s (%s bytes)", card.id, card.picture_bytes)
    return await _tell_others(card, current_user)


@router.delete("/storyboards/{storyboard_id}/cards/{card_id}/picture", response_model=CardResponse)
async def delete_card_picture(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Go back to the drawn thumbnail."""
    card = await _editable_card(storyboard_id, card_id, current_user, db)
    forget_picture(card)
    db.commit()
    db.refresh(card)
    return await _tell_others(card, current_user)


@router.get("/pictures/{key:path}")
async def get_picture(key: str, e: int = Query(0), s: str = Query("")):
    """A shot's picture, for anyone holding the signed link the card gave them."""
    if not is_picture_key(key):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such picture")
    if not picture_link_opens(key, e, s):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This picture link has expired. Reload the page.")
    storage = get_storage()
    url = storage.url(key, 3600)
    if url:
        return RedirectResponse(url, status_code=status.HTTP_302_FOUND)
    path = storage.local_path(key)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This picture is missing")
    # The key changes with every new picture, so the file under it never does
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400, immutable"})
