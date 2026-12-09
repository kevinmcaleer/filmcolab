"""
Review links and guest reviewers (epic #252, issue #237).

A review link lets someone without a FilmColab account watch one cut. The
token in the URL is the credential, as with account invitations (PR #140).
On first open the client gives a name and email and becomes a guest
reviewer on that link; ``session_token`` goes in a cookie so they are
remembered, and every note they write carries their name and email.
"""
import secrets

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


def generate_review_token() -> str:
    """Random 32-byte url-safe token (43 characters)."""
    return secrets.token_urlsafe(32)


class ReviewLink(Base):
    """A guest link to one cut, with optional expiry and password."""
    __tablename__ = "review_links"

    id = Column(Integer, primary_key=True, index=True)
    cut_id = Column(Integer, ForeignKey("cuts.id", ondelete="CASCADE"), nullable=False, index=True)
    token = Column(String(64), unique=True, nullable=False, default=generate_review_token, index=True)
    # Who the link is for, as the editor sees it: "Acme marketing"
    label = Column(String(255), nullable=False, default="", server_default="")
    password_hash = Column(String(255), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)

    cut = relationship("Cut", back_populates="review_links")
    creator = relationship("User")
    reviewers = relationship(
        "GuestReviewer", back_populates="review_link", cascade="all, delete-orphan",
        order_by="GuestReviewer.created_at",
    )


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


class GuestReviewer(Base):
    """Someone who opened a review link and gave their name and email."""
    __tablename__ = "guest_reviewers"

    id = Column(Integer, primary_key=True, index=True)
    review_link_id = Column(Integer, ForeignKey("review_links.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    email = Column(String(255), nullable=False)
    session_token = Column(String(64), unique=True, nullable=False, default=generate_session_token, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_seen_at = Column(DateTime(timezone=True), server_default=func.now())

    review_link = relationship("ReviewLink", back_populates="reviewers")
