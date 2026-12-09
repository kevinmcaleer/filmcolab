"""
Invitation schemas: invite people without an account by email.
"""
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, EmailStr

from app.api.collaborator_schemas import GrantableRole


class InvitationCreate(BaseModel):
    """Invite an email address that has no account yet."""
    email: EmailStr
    role: GrantableRole = "viewer"


class InvitationResponse(BaseModel):
    """A pending invitation, as the owner sees it in the share dialog."""
    id: int
    storyboard_id: int
    email: str
    role: str
    created_at: Optional[datetime] = None
    expires_at: datetime
    expired: bool
    invite_url: str


class InvitationCreated(InvitationResponse):
    """A new invitation, and whether its email went out."""
    email_sent: bool


class InvitationPreview(BaseModel):
    """What the invite page shows to whoever opens the link (no login needed)."""
    storyboard_title: str
    invited_by_username: Optional[str] = None
    role: str
    status: Literal["pending", "accepted", "expired"]


class InvitationAccepted(BaseModel):
    """Where to go after accepting."""
    storyboard_id: int
