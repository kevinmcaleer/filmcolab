"""
Invitation API: share a storyboard with someone who has no account yet.

The owner invites an email address and gets a link (emailed too when email is
configured). Whoever opens the link registers or logs in and accepts it, which
makes them a collaborator with the invited role. Links are single-use and
expire after INVITATION_EXPIRE_DAYS.
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import List
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, StoryboardInvitation, CollaborationRole
from app.api.invitation_schemas import (
    InvitationCreate, InvitationResponse, InvitationCreated, InvitationPreview, InvitationAccepted,
)
from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard, get_storyboard_role
from app.api.collaborators import add_collaborator_row
from app.api.teleprompter import public_base_url
from app.services.email import is_email_configured, send_invitation_email
from app.models.invitation import generate_invitation_token
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(tags=["invitations"])


def as_utc(moment: datetime) -> datetime:
    """SQLite returns naive datetimes (stored as UTC); Postgres returns aware ones."""
    return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment


def is_expired(invitation: StoryboardInvitation) -> bool:
    return as_utc(invitation.expires_at) < datetime.now(timezone.utc)


def invite_url(request: Request, token: str) -> str:
    return f"{public_base_url(str(request.base_url))}/invite/{token}"


def invitation_entry(request: Request, invitation: StoryboardInvitation) -> InvitationResponse:
    return InvitationResponse(
        id=invitation.id, storyboard_id=invitation.storyboard_id, email=invitation.email,
        role=invitation.role, created_at=invitation.created_at, expires_at=invitation.expires_at,
        expired=is_expired(invitation), invite_url=invite_url(request, invitation.token),
    )


def pending_invitation(db: Session, storyboard_id: int, email: str):
    return db.query(StoryboardInvitation).filter(
        StoryboardInvitation.storyboard_id == storyboard_id,
        StoryboardInvitation.email == email,
    ).first()


def find_invitation_or_404(db: Session, token: str) -> StoryboardInvitation:
    invitation = db.query(StoryboardInvitation).filter(StoryboardInvitation.token == token).first()
    if not invitation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation not found")
    return invitation


def issue_invitation(db: Session, storyboard: Storyboard, email: str, role: str, invited_by: int) -> StoryboardInvitation:
    """
    Create the invitation, or renew a previous one for the same address with a
    new token (so an old link stops working) and a fresh expiry.
    """
    invitation = pending_invitation(db, storyboard.id, email)
    if invitation is None:
        invitation = StoryboardInvitation(storyboard_id=storyboard.id, email=email)
        db.add(invitation)
    invitation.role = role
    invitation.invited_by = invited_by
    invitation.token = generate_invitation_token()
    invitation.expires_at = datetime.now(timezone.utc) + timedelta(days=settings.INVITATION_EXPIRE_DAYS)
    invitation.accepted_at = None
    invitation.accepted_by = None
    db.commit()
    db.refresh(invitation)
    return invitation


@router.post("/storyboards/{storyboard_id}/invitations", response_model=InvitationCreated,
             status_code=status.HTTP_201_CREATED)
async def create_invitation(
    storyboard_id: int,
    data: InvitationCreate,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Invite an email address that has no account (owner only)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    email = data.email.strip().lower()
    if db.query(User).filter(func.lower(User.email) == email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That email already has an account; add them as a collaborator instead"
        )

    invitation = issue_invitation(db, storyboard, email, data.role, current_user.id)
    url = invite_url(request, invitation.token)
    email_sent = is_email_configured()
    if email_sent:
        background_tasks.add_task(
            send_invitation_email, email, storyboard.title, current_user.username, invitation.role, url
        )
    logger.info(f"Invitation {invitation.id} issued for storyboard {storyboard_id} by user {current_user.id}")
    return InvitationCreated(**invitation_entry(request, invitation).model_dump(), email_sent=email_sent)


@router.get("/storyboards/{storyboard_id}/invitations", response_model=List[InvitationResponse])
async def list_invitations(
    storyboard_id: int,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Invitations not yet accepted, oldest first (owner only)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    invitations = db.query(StoryboardInvitation).filter(
        StoryboardInvitation.storyboard_id == storyboard_id,
        StoryboardInvitation.accepted_at.is_(None),
    ).order_by(StoryboardInvitation.id).all()
    return [invitation_entry(request, i) for i in invitations]


@router.delete("/storyboards/{storyboard_id}/invitations/{invitation_id}",
               status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invitation(
    storyboard_id: int,
    invitation_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Revoke an invitation so its link stops working (owner only)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    invitation = db.query(StoryboardInvitation).filter(
        StoryboardInvitation.id == invitation_id,
        StoryboardInvitation.storyboard_id == storyboard_id,
    ).first()
    if not invitation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation not found")
    db.delete(invitation)
    db.commit()


def invitation_status(invitation: StoryboardInvitation) -> str:
    if invitation.accepted_at:
        return "accepted"
    return "expired" if is_expired(invitation) else "pending"


@router.get("/invitations/{token}", response_model=InvitationPreview)
async def preview_invitation(token: str, db: Session = Depends(get_db)):
    """What an invitation is for. No login needed; reveals no email addresses."""
    invitation = find_invitation_or_404(db, token)
    return InvitationPreview(
        storyboard_title=invitation.storyboard.title,
        invited_by_username=invitation.inviter.username if invitation.inviter else None,
        role=invitation.role,
        status=invitation_status(invitation),
    )


@router.post("/invitations/{token}/accept", response_model=InvitationAccepted)
async def accept_invitation(
    token: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Join the storyboard with the invited role. Someone who already has access
    just uses up the invitation. A used or expired link returns 410.
    """
    invitation = find_invitation_or_404(db, token)
    state = invitation_status(invitation)
    if state != "pending":
        detail = "This invitation has already been used" if state == "accepted" else "This invitation has expired"
        raise HTTPException(status_code=status.HTTP_410_GONE, detail=detail)

    storyboard = invitation.storyboard
    if get_storyboard_role(storyboard, current_user, db) is None:
        add_collaborator_row(db, storyboard, current_user, CollaborationRole(invitation.role), invitation.invited_by)

    invitation.accepted_at = datetime.now(timezone.utc)
    invitation.accepted_by = current_user.id
    db.commit()
    logger.info(f"Invitation {invitation.id} accepted by user {current_user.id}")
    return InvitationAccepted(storyboard_id=storyboard.id)
