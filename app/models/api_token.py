"""
Personal API tokens: long-lived bearer tokens a user creates for tools such
as the MCP server, so an agent never needs the login password. Only a SHA-256
hash of each token is stored; the token itself is shown once, when created.
"""
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class ApiToken(Base):
    """A named personal access token, revocable from the profile page."""
    __tablename__ = "api_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    token_hash = Column(String(64), unique=True, nullable=False, index=True)
    # First characters of the token, so the user can tell tokens apart
    prefix = Column(String(16), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User")
