"""
A project's slides (epic #451, issue #445): the slide markdown, stored as
typed, and its earlier versions.
"""
from datetime import datetime
from typing import Optional

import asyncio
import json
import re

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import Card, ExportHistory, SlideDeckVersion, User, get_db
from app.services.card_pictures import picture_bytes, picture_url
from app.services.keynote_export import (KEYNOTE_MEDIA_TYPE, SHOT_REF, SlidesError, build_keynote,
                                         deck_filename, project_pictures)
from app.services.slide_decks import count_slides, get_deck, save_slides
from app.services.slide_styles import deck_style, usable_by
from app.services.slides_from_script import merge_sections, script_sections
from app.services.workflow_steps import complete_auto_steps

router = APIRouter(prefix="/storyboards", tags=["slides"])


class SlidesWrite(BaseModel):
    markdown: str = Field(..., max_length=1_000_000)
    # Always keep the deck it replaces as a version, as MCP writes do (issue #450)
    keep_version: bool = False


class SlidesRead(BaseModel):
    markdown: str
    slides: int
    saved_at: Optional[datetime] = None
    saved_by: Optional[str] = None
    # False until the project's slides are first saved
    exists: bool
    # A link for each shot picture the slides name as shot:<card id>, for the preview
    pictures: dict[str, str] = {}
    # The deck's own style ref, or null for the owner's default; and the style it gets (issue #447)
    style_ref: Optional[str] = None
    style: Optional[dict] = None


class ScriptSectionRead(BaseModel):
    key: str
    title: str
    hash: str
    markdown: str


class FromScriptResult(SlidesRead):
    added: int


class StyleChoice(BaseModel):
    # null goes back to the project owner's default
    ref: Optional[str] = Field(None, max_length=40)


class SlideVersionSummary(BaseModel):
    id: int
    created_at: datetime
    author: Optional[str] = None
    slides: int


class SlideVersionDetail(SlideVersionSummary):
    markdown: str


def slides_read(deck, db: Session, storyboard=None) -> dict:
    storyboard = storyboard or deck.storyboard
    style = deck_style(db, deck.style_ref if deck else None, storyboard.owner)
    chosen = {"ref": style["ref"], "name": style["name"]}
    if deck is None:
        return {"markdown": "", "slides": 0, "saved_at": None, "saved_by": None, "exists": False, "pictures": {},
                "style_ref": None, "style": chosen}
    return {"markdown": deck.markdown, "slides": count_slides(deck.markdown), "saved_at": deck.saved_at,
            "saved_by": deck.saver.username if deck.saver else None, "exists": True,
            "pictures": shot_picture_links(db, deck.storyboard_id, deck.markdown),
            "style_ref": deck.style_ref, "style": chosen}


SHOT_IN_TEXT = re.compile(r"\(\s*(shot:\d+)")


def shot_picture_links(db: Session, storyboard_id: int, markdown: str) -> dict:
    """shot:<card id> for each shot the markdown names that has a picture, with a link to it."""
    ids = {int(SHOT_REF.match(ref).group(1)) for ref in SHOT_IN_TEXT.findall(markdown)}
    if not ids:
        return {}
    cards = db.query(Card.id, Card.picture_key).filter(
        Card.storyboard_id == storyboard_id, Card.id.in_(ids), Card.picture_key.isnot(None))
    return {f"shot:{card_id}": picture_url(key) for card_id, key in cards}


def shot_picture_key(db: Session, storyboard_id: int):
    def key(card_id: int):
        card = db.query(Card.picture_key).filter(Card.storyboard_id == storyboard_id, Card.id == card_id).first()
        return card.picture_key if card else None
    return key


def version_summary(version: SlideDeckVersion) -> dict:
    return {"id": version.id, "created_at": version.created_at,
            "author": version.user.username if version.user else None, "slides": count_slides(version.markdown)}


def get_version(db: Session, deck, version_id: int) -> SlideDeckVersion:
    version = None if deck is None else db.query(SlideDeckVersion).filter(
        SlideDeckVersion.id == version_id, SlideDeckVersion.deck_id == deck.id).first()
    if version is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That version of the slides isn't here.")
    return version


@router.get("/{storyboard_id}/slides", response_model=SlidesRead)
async def read_slides(storyboard_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The project's slide markdown, empty when it has no slides."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return slides_read(get_deck(db, storyboard), db, storyboard)


@router.put("/{storyboard_id}/slides", response_model=SlidesRead)
async def write_slides(storyboard_id: int, body: SlidesWrite, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Store the slide markdown as typed. The deck it replaces is kept as a version."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    return slides_read(save_slides(db, storyboard, body.markdown, current_user.id,
                                   keep_version=body.keep_version), db)


@router.get("/{storyboard_id}/slides/versions", response_model=list[SlideVersionSummary])
async def list_slide_versions(storyboard_id: int, current_user: User = Depends(get_current_user),
                              db: Session = Depends(get_db)):
    """Earlier versions of the slides, newest first."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    deck = get_deck(db, storyboard)
    return [version_summary(v) for v in deck.versions] if deck else []


@router.get("/{storyboard_id}/slides/versions/{version_id}", response_model=SlideVersionDetail)
async def read_slide_version(storyboard_id: int, version_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """One earlier version of the slides, in full."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    version = get_version(db, get_deck(db, storyboard), version_id)
    return {**version_summary(version), "markdown": version.markdown}


@router.post("/{storyboard_id}/slides/versions/{version_id}/restore", response_model=SlidesRead)
async def restore_slide_version(storyboard_id: int, version_id: int,
                                current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Put an earlier version back. The deck it replaces is kept as a version too."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    version = get_version(db, get_deck(db, storyboard), version_id)
    return slides_read(save_slides(db, storyboard, version.markdown, current_user.id, keep_version=True), db)


def sections_of(db: Session, storyboard):
    from app.services.script_sync import storyboard_markdown
    return script_sections(storyboard_markdown(db, storyboard), storyboard.title, storyboard.description)


@router.get("/{storyboard_id}/slides/script-sections", response_model=list[ScriptSectionRead])
async def read_script_sections(storyboard_id: int, current_user: User = Depends(get_current_user),
                               db: Session = Depends(get_db)):
    """The slide each part of the script makes now: the title slide, then one per section (issue #446)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return [section.to_dict() for section in sections_of(db, storyboard)]


@router.post("/{storyboard_id}/slides/from-script", response_model=FromScriptResult)
async def make_slides_from_script(storyboard_id: int, current_user: User = Depends(get_current_user),
                                  db: Session = Depends(get_db)):
    """
    Add a slide for each part of the script the deck doesn't have yet. Slides
    already there are kept as they are; the deck before is kept as a version.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    deck = get_deck(db, storyboard)
    markdown, added = merge_sections(deck.markdown if deck else "", sections_of(db, storyboard))
    if added:
        deck = save_slides(db, storyboard, markdown, current_user.id, keep_version=True)
    return {**slides_read(deck, db, storyboard), "added": added}


@router.put("/{storyboard_id}/slides/style", response_model=SlidesRead)
async def choose_slide_style(storyboard_id: int, body: StyleChoice, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """The style the project's slides are downloaded in: a built-in, yours or the owner's; null for the default."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if body.ref is not None and not usable_by(db, body.ref, current_user, storyboard.user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That slide style isn't yours or has gone.")
    deck = get_deck(db, storyboard) or save_slides(db, storyboard, "", current_user.id)
    deck.style_ref = body.ref
    db.commit()
    return slides_read(deck, db, storyboard)


@router.get("/{storyboard_id}/slides/keynote")
async def download_keynote(storyboard_id: int, aspect: str = Query("16:9"),
                           current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    The slides as a Keynote (.key) file, made on the server with pykeynote. Pictures
    that can't be found are left out and listed, by slide, in the X-Slides-Missing header.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    deck = get_deck(db, storyboard)
    source = project_pictures(storyboard.id, shot_picture_key(db, storyboard.id), picture_bytes)
    try:
        # pykeynote is CPU-bound; keep the event loop (and live editing) responsive
        style = deck_style(db, deck.style_ref if deck else None, storyboard.owner)["settings"]
        built = await asyncio.to_thread(build_keynote, deck.markdown if deck else "", source, aspect, style)
    except SlidesError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))
    db.add(ExportHistory(storyboard_id=storyboard.id, user_id=current_user.id, export_type="keynote"))
    complete_auto_steps(storyboard.id, "slides_exported", db)
    db.commit()
    missing = [{"slide": m.slide, "src": m.src, "reason": m.reason} for m in built.missing]
    return Response(content=built.data, media_type=KEYNOTE_MEDIA_TYPE, headers={
        "Content-Disposition": f'attachment; filename="{deck_filename(storyboard.title, ".key")}"',
        "X-Slides-Missing": json.dumps(missing),
    })


@router.get("/{storyboard_id}/slides/markdown")
async def download_slide_markdown(storyboard_id: int, current_user: User = Depends(get_current_user),
                                  db: Session = Depends(get_db)):
    """The slide markdown as a .md file, to keep or open with pykeynote elsewhere."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    deck = get_deck(db, storyboard)
    return Response(content=deck.markdown if deck else "", media_type="text/markdown; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="{deck_filename(storyboard.title, " slides.md")}"',
    })
