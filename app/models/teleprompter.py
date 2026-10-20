"""
Teleprompter pairing model: one-time codes that let a phone open a
storyboard's teleprompter in display mode without logging in.
"""
import secrets

from sqlalchemy import Column, Integer, String, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


def generate_pairing_code() -> str:
    """Random 32-byte url-safe code (43 characters)."""
    return secrets.token_urlsafe(32)


class TeleprompterPairing(Base):
    """A single-use, short-lived code shown as a QR code to pair a display device."""
    __tablename__ = "teleprompter_pairings"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(64), unique=True, nullable=False, default=generate_pairing_code, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)

    storyboard = relationship("Storyboard", back_populates="teleprompter_pairings")
    created_by = relationship("User")
