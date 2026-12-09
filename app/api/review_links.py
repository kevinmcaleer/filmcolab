"""
Review links: send a client a cut to watch without an account (issue #237).

Editors (owners and editors of the project) create, list, revoke and email
links under ``/api/cuts/{id}/review-links`` and ``/api/review-links/{id}``.

Guests use ``/api/review/{token}`` only. Opening it shows the cut's title;
``POST /api/review/{token}/join`` with a name, email and the password (if the
link has one) makes them a guest reviewer and sets a cookie that remembers
them on that link. ``get_guest_reviewer`` is the dependency later guest
endpoints (notes, #239) use: it refuses revoked and expired links and anyone
without the cookie. A guest can reach nothing else in the project.
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.api.cuts import cut_response, find_cut
from app.api.dependencies import get_current_user
from app.api.review_schemas import (
    GuestJoin, GuestReviewerInfo, ReviewerSummary, ReviewLinkCreate, ReviewLinkEmail,
    ReviewLinkList, ReviewLinkResponse, ReviewSession,
)
from app.models import CutStatus, GuestReviewer, ReviewLink, User, get_db
from app.services import email as email_service
from app.services.auth import get_password_hash, verify_password
from app.services.rate_limit import rate_limited
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(tags=["review links"])

COOKIE_PREFIX = "fc_review_"
guest_rate = rate_limited("review", limit=120)
join_rate = rate_limited("review-join", limit=10)


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """SQLite gives naive datetimes (stored as UTC), Postgres aware ones."""
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def review_url(link: ReviewLink) -> str:
    return f"{settings.APP_BASE_URL}/review/{link.token}"


def link_response(link: ReviewLink) -> ReviewLinkResponse:
    return ReviewLinkResponse(
        id=link.id,
        cut_id=link.cut_id,
        label=link.label or "",
        url=review_url(link),
        has_password=bool(link.password_hash),
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        created_at=link.created_at,
        created_by=(link.creator.full_name or link.creator.username) if link.creator else None,
        reviewers=[
            ReviewerSummary(name=r.name, email=r.email, created_at=r.created_at, last_seen_at=r.last_seen_at)
            for r in link.reviewers
        ],
    )


async def find_link(link_id: int, user: User, db: Session) -> ReviewLink:
    """A review link on a cut the user can edit."""
    link = db.get(ReviewLink, link_id)
    if link is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Review link not found")
    await find_cut(link.cut_id, user, db, require_editor=True)
    return link


# --- Editors ------------------------------------------------------------------

@router.post("/cuts/{cut_id}/review-links", response_model=ReviewLinkResponse, status_code=status.HTTP_201_CREATED)
async def create_review_link(
    cut_id: int,
    body: ReviewLinkCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Make a link a client can open to review this cut."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    if cut.status != CutStatus.READY:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Wait until the cut is ready, then share it.")
    link = ReviewLink(
        cut_id=cut.id,
        label=body.label.strip(),
        created_by=current_user.id,
        expires_at=now_utc() + timedelta(days=body.expires_in_days) if body.expires_in_days else None,
        password_hash=get_password_hash(body.password) if body.password else None,
    )
    db.add(link)
    db.commit()
    db.refresh(link)
    logger.info("User %s made review link %s for cut %s", current_user.id, link.id, cut.id)
    return link_response(link)


@router.get("/cuts/{cut_id}/review-links", response_model=ReviewLinkList)
async def list_review_links(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The cut's review links, newest first, with who has opened each."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    links = sorted(cut.review_links, key=lambda link: link.id, reverse=True)
    return ReviewLinkList(links=[link_response(link) for link in links], email_enabled=email_service.is_email_configured())


@router.post("/review-links/{link_id}/revoke", response_model=ReviewLinkResponse)
async def revoke_review_link(link_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Turn a link off. Anyone who opens it afterwards sees that it was turned off."""
    link = await find_link(link_id, current_user, db)
    if link.revoked_at is None:
        link.revoked_at = now_utc()
        db.commit()
        db.refresh(link)
    return link_response(link)


@router.post("/review-links/{link_id}/email")
async def email_review_link(
    link_id: int,
    body: ReviewLinkEmail,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Email the link to a client, when the server can send mail."""
    link = await find_link(link_id, current_user, db)
    if link.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This link is turned off. Make a new one to send.")
    if not email_service.is_email_configured():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Email isn't set up on this server. Copy the link instead.")
    sender = current_user.full_name or current_user.username
    expires = as_utc(link.expires_at)
    html = email_service.render_review_link_email(
        cut_title=link.cut.title,
        sender=sender,
        review_url=review_url(link),
        message=body.message.strip(),
        expires=expires.strftime("%-d %B %Y") if expires else "",
        has_password=bool(link.password_hash),
    )
    sent = await email_service.send_review_link_email(body.email, f"{sender} sent you {link.cut.title} to review", html)
    if not sent:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Couldn't send the email. Copy the link and send it yourself.")
    return {"sent": True}


# --- Guests -------------------------------------------------------------------

def open_link(token: str, db: Session) -> ReviewLink:
    """The link for a token, or a clear message about why it can't be opened."""
    link = db.query(ReviewLink).filter(ReviewLink.token == token).first()
    if link is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This review link doesn't exist. Check you copied all of it.")
    if link.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This review link was turned off. Ask the person who sent it for a new one.")
    expires = as_utc(link.expires_at)
    if expires is not None and expires <= now_utc():
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=f"This review link expired on {expires.strftime('%-d %B %Y')}. Ask the person who sent it for a new one.",
        )
    return link


def reviewer_from_cookie(link: ReviewLink, request: Request, db: Session) -> Optional[GuestReviewer]:
    session_token = request.cookies.get(f"{COOKIE_PREFIX}{link.id}")
    if not session_token:
        return None
    return db.query(GuestReviewer).filter(
        GuestReviewer.review_link_id == link.id,
        GuestReviewer.session_token == session_token,
    ).first()


def review_session(link: ReviewLink, reviewer: Optional[GuestReviewer]) -> ReviewSession:
    session = ReviewSession(title=link.cut.title, needs_password=bool(link.password_hash))
    if reviewer is not None:
        session.reviewer = GuestReviewerInfo(name=reviewer.name, email=reviewer.email)
        session.cut = cut_response(link.cut)
    return session


async def get_guest_reviewer(
    token: str,
    request: Request,
    db: Session = Depends(get_db),
    _: None = Depends(guest_rate),
) -> GuestReviewer:
    """The guest reviewer on an open link, from their cookie, or 401."""
    link = open_link(token, db)
    reviewer = reviewer_from_cookie(link, request, db)
    if reviewer is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Give your name and email to review this cut.")
    return reviewer


@router.get("/review/{token}", response_model=ReviewSession)
async def get_review(token: str, request: Request, db: Session = Depends(get_db), _: None = Depends(guest_rate)):
    """What a guest sees: the title until they join, then the cut."""
    link = open_link(token, db)
    reviewer = reviewer_from_cookie(link, request, db)
    if reviewer is not None:
        reviewer.last_seen_at = now_utc()
        db.commit()
    return review_session(link, reviewer)


@router.post("/review/{token}/join", response_model=ReviewSession)
async def join_review(
    token: str,
    body: GuestJoin,
    response: Response,
    db: Session = Depends(get_db),
    _: None = Depends(join_rate),
):
    """Give a name and email (and the password, if asked) to start reviewing."""
    link = open_link(token, db)
    if link.password_hash and not verify_password(body.password or "", link.password_hash):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="That password isn't right. Check it with the person who sent the link.")

    email = body.email.strip().lower()
    reviewer = db.query(GuestReviewer).filter(
        GuestReviewer.review_link_id == link.id, GuestReviewer.email == email
    ).first()
    if reviewer is None:
        reviewer = GuestReviewer(review_link_id=link.id, email=email, name=body.name.strip())
        db.add(reviewer)
    else:
        reviewer.name = body.name.strip()
    reviewer.last_seen_at = now_utc()
    db.commit()
    db.refresh(reviewer)

    response.set_cookie(
        f"{COOKIE_PREFIX}{link.id}",
        reviewer.session_token,
        max_age=365 * 24 * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.APP_BASE_URL.startswith("https://"),
    )
    logger.info("Guest reviewer %s joined review link %s", reviewer.id, link.id)
    return review_session(link, reviewer)
