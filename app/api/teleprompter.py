"""
Teleprompter phone pairing: a laptop shows a QR code; the phone scans it and
gets a display-only token for that storyboard instead of logging in.
"""
import logging
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import segno
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, TeleprompterPairing
from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard, get_storyboard_role
from app.services.auth import create_display_token
from app.services.rate_limit import rate_limited
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(tags=["teleprompter"])

# Guessing pairing codes (#62)
pair_rate = rate_limited("teleprompter-pair", limit=10)


class PairingResponse(BaseModel):
    code: str
    url: str
    absolute_url: str
    qr_svg: str
    expires_at: datetime


class PairRequest(BaseModel):
    code: str


class DisplayTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    storyboard_id: int
    expires_in: int


def _utc(moment: datetime) -> datetime:
    """Treat naive datetimes (SQLite drops the zone) as UTC."""
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def display_url(storyboard_id: int, code: str) -> str:
    return f"/storyboards/{storyboard_id}/teleprompter?mode=display&mirror=1&pair={code}"


LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def public_base_url(request_base_url: str) -> str:
    """
    The address a phone should open: APP_BASE_URL, unless that is left at a
    localhost default, in which case the address the laptop itself used.
    """
    configured = settings.APP_BASE_URL.rstrip("/")
    if urlsplit(configured).hostname in LOCAL_HOSTS:
        return request_base_url.rstrip("/")
    return configured


def absolute_display_url(base_url: str, storyboard_id: int, code: str) -> str:
    return base_url + display_url(storyboard_id, code)


def qr_code_svg(text: str) -> str:
    """Inline SVG of a QR code for `text`, drawn here so no CDN is needed."""
    return segno.make(text, error="m").svg_inline(scale=6, border=2, omitsize=True)


PAIRING_UNAVAILABLE = (
    "Could not save a pairing code. The teleprompter_pairings table may be "
    "missing: run 'alembic upgrade head' on the server."
)


@router.post("/storyboards/{storyboard_id}/teleprompter/pairing", response_model=PairingResponse)
async def create_pairing(
    storyboard_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Issue a one-time pairing code for this storyboard's teleprompter display.

    Any owner or collaborator may pair a phone. Issuing a code replaces the
    storyboard's earlier unused codes.
    """
    await get_user_storyboard(storyboard_id, current_user, db)

    try:
        pairing = _replace_pairing_code(db, storyboard_id, current_user.id)
    except SQLAlchemyError:
        db.rollback()
        logger.exception(f"Could not issue a teleprompter pairing code for storyboard {storyboard_id}")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=PAIRING_UNAVAILABLE)

    logger.info(f"Teleprompter pairing code issued for storyboard {storyboard_id} by user {current_user.id}")
    absolute_url = absolute_display_url(public_base_url(str(request.base_url)), storyboard_id, pairing.code)
    return PairingResponse(
        code=pairing.code,
        url=display_url(storyboard_id, pairing.code),
        absolute_url=absolute_url,
        qr_svg=qr_code_svg(absolute_url),
        expires_at=_utc(pairing.expires_at)
    )


def _replace_pairing_code(db: Session, storyboard_id: int, user_id: int) -> TeleprompterPairing:
    """Delete the storyboard's unused codes and store a fresh one."""
    db.query(TeleprompterPairing).filter(
        TeleprompterPairing.storyboard_id == storyboard_id,
        TeleprompterPairing.used_at.is_(None)
    ).delete(synchronize_session=False)

    pairing = TeleprompterPairing(
        storyboard_id=storyboard_id,
        created_by_user_id=user_id,
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.TELEPROMPTER_PAIRING_MINUTES)
    )
    db.add(pairing)
    db.commit()
    db.refresh(pairing)
    return pairing


@router.post("/teleprompter/pair", response_model=DisplayTokenResponse, dependencies=[Depends(pair_rate)])
async def pair_display(request: PairRequest, db: Session = Depends(get_db)):
    """
    Exchange a pairing code for a display token. Each code works once.

    The token can only read this storyboard's script and join its teleprompter
    room, and only while the user who paired still has access to the storyboard.
    """
    pairing = db.query(TeleprompterPairing).filter(TeleprompterPairing.code == request.code).first()
    now = datetime.now(timezone.utc)

    if not pairing or pairing.used_at is not None or _utc(pairing.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This pairing code is invalid or has expired"
        )

    user = pairing.created_by
    storyboard = db.query(Storyboard).filter(Storyboard.id == pairing.storyboard_id).first()
    if not user.is_active or get_storyboard_role(storyboard, user, db) is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The account that paired this phone can no longer open this storyboard"
        )

    pairing.used_at = now
    db.commit()

    logger.info(f"Teleprompter display paired for storyboard {pairing.storyboard_id}")
    return DisplayTokenResponse(
        access_token=create_display_token(user.username, pairing.storyboard_id, user.token_version or 0),
        storyboard_id=pairing.storyboard_id,
        expires_in=settings.TELEPROMPTER_DISPLAY_TOKEN_HOURS * 3600
    )
