"""
User, Account, and Email Verification Token models.
"""
import secrets
from sqlalchemy import UniqueConstraint, Boolean, Column, Integer, String, DateTime, Enum, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
import enum

from app.models.database import Base


def generate_verification_token():
    """Generate a secure random verification token."""
    return secrets.token_urlsafe(32)


class AccountType(str, enum.Enum):
    """Account type enumeration."""
    FREE = "free"
    PREMIUM = "premium"
    PRO = "pro"


class User(Base):
    """User model."""
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    username = Column(String(100), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(255))
    theme = Column(String(10))  # 'light', 'dark' or 'system'; null until chosen
    # Reading speed for script timings (issue #326); null means DEFAULT_WORDS_PER_MINUTE
    words_per_minute = Column(Integer, nullable=True)
    # Film or YouTube words and menus for their projects (issue #325); NULL tells it from the script
    writing_style = Column(String(10), nullable=True)
    # The slide style new decks use, as a style ref ("builtin:<key>" or "style:<id>"); NULL is the first built-in (issue #447)
    default_slide_style = Column(String(40), nullable=True)
    is_active = Column(Boolean, default=True)
    is_verified = Column(Boolean, default=False)
    # In every login token; raised on a password change or "Log out everywhere",
    # which turns all older tokens away (#94)
    token_version = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    account = relationship("Account", back_populates="user", uselist=False)
    storyboards = relationship("Storyboard", back_populates="owner", foreign_keys="Storyboard.user_id")
    collaborations = relationship(
        "StoryboardCollaborator",
        back_populates="user",
        foreign_keys="StoryboardCollaborator.user_id"
    )
    characters = relationship("Character", back_populates="user")
    actors = relationship("Actor", back_populates="user")
    locations = relationship("Location", back_populates="user")
    props = relationship("Prop", back_populates="user")
    comments = relationship("Comment", back_populates="user")


class Account(Base):
    """Account model for subscription management."""
    __tablename__ = "accounts"
    # One account per user, which everything assumes (#65)
    __table_args__ = (UniqueConstraint("user_id", name="uq_accounts_user_id"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    account_type = Column(Enum(AccountType), nullable=False, default=AccountType.FREE)
    stripe_customer_id = Column(String(255), unique=True)
    stripe_subscription_id = Column(String(255))
    subscription_status = Column(String(50))
    subscription_start_date = Column(DateTime(timezone=True))
    subscription_end_date = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="account")


class EmailVerificationToken(Base):
    """Email verification token model."""
    __tablename__ = "email_verification_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    token = Column(String(64), unique=True, nullable=False, default=generate_verification_token, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)

    # Relationships
    user = relationship("User", backref="verification_tokens")
