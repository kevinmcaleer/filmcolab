"""
Storyboard invitations: a link that lets someone without an account join a
storyboard once they register (or log in).
"""
import secrets

from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


def generate_invitation_token() -> str:
    """Random 32-byte url-safe token (43 characters)."""
    return secrets.token_urlsafe(32)


class StoryboardInvitation(Base):
    """
    A pending invitation to a storyboard, sent to an email address.

    The token is the credential: whoever opens the link and accepts it while
    logged in joins with the invited role, whatever their account's email.
    """
    __tablename__ = "storyboard_invitations"
    __table_args__ = (
        UniqueConstraint("storyboard_id", "email", name="uq_storyboard_invitations_storyboard_email"),
    )

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    email = Column(String(255), nullable=False)
    # "editor" or "viewer"; ownership is never granted
    role = Column(String(20), nullable=False, default="viewer")
    token = Column(String(64), unique=True, nullable=False, default=generate_invitation_token, index=True)
    invited_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    accepted_at = Column(DateTime(timezone=True), nullable=True)
    accepted_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    storyboard = relationship("Storyboard", back_populates="invitations")
    inviter = relationship("User", foreign_keys=[invited_by])
