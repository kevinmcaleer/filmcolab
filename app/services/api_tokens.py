"""
Personal API tokens (Issue #80): create, look up and revoke.

A token is `fc_` plus 43 url-safe random characters. Only its SHA-256 hash is
stored, so a leaked database does not leak working tokens; a fast hash is
enough because the token itself has 256 bits of randomness.
"""
import hashlib
import logging
import secrets
from datetime import datetime, timezone
from typing import Optional, Tuple

from sqlalchemy.orm import Session

from app.models import ApiToken, User

logger = logging.getLogger(__name__)

TOKEN_PREFIX = "fc_"
PREFIX_LENGTH = 10  # characters kept in clear to tell tokens apart
MAX_TOKENS_PER_USER = 20


def is_api_token(token: str) -> bool:
    """Whether a bearer token is a personal API token (rather than a JWT)."""
    return token.startswith(TOKEN_PREFIX)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_api_token(db: Session, user: User, name: str) -> Tuple[ApiToken, str]:
    """Store a new token for the user; returns the row and the token itself."""
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    row = ApiToken(
        user_id=user.id,
        name=name,
        token_hash=hash_token(token),
        prefix=token[:PREFIX_LENGTH],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    logger.info("API token %s created for user %s", row.id, user.id)
    return row, token


def active_token_count(db: Session, user: User) -> int:
    return db.query(ApiToken).filter(
        ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None)
    ).count()


def user_for_api_token(db: Session, token: str) -> Optional[User]:
    """The user an unrevoked token belongs to, recording its use; None if unknown."""
    row = db.query(ApiToken).filter(
        ApiToken.token_hash == hash_token(token), ApiToken.revoked_at.is_(None)
    ).first()
    if row is None:
        return None
    row.last_used_at = datetime.now(timezone.utc)
    db.commit()
    user = row.user
    # Work done with a token is credited to its name, e.g. "Claude Code" (issue #200)
    user.api_token_name = row.name
    return user


def revoke_api_token(db: Session, user: User, token_id: int) -> Optional[ApiToken]:
    """Revoke one of the user's tokens; None if it is not theirs."""
    row = db.query(ApiToken).filter(
        ApiToken.id == token_id, ApiToken.user_id == user.id
    ).first()
    if row is None:
        return None
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()
        logger.info("API token %s revoked by user %s", row.id, user.id)
    return row
