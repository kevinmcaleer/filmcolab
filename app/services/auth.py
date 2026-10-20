"""
Authentication utilities for JWT token management.
"""
from datetime import datetime, timedelta
from typing import Optional
import bcrypt
from jose import JWTError, jwt
from config.settings import settings


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against a hash."""
    return bcrypt.checkpw(
        plain_password.encode("utf-8"),
        hashed_password.encode("utf-8"),
    )


def get_password_hash(password: str) -> str:
    """Hash a password."""
    return bcrypt.hashpw(
        password.encode("utf-8"),
        bcrypt.gensalt(),
    ).decode("utf-8")


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """
    Create a JWT access token.
    
    Args:
        data: Data to encode in the token
        expires_delta: Token expiration time
        
    Returns:
        Encoded JWT token
    """
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        )
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(
        to_encode, 
        settings.JWT_SECRET_KEY, 
        algorithm=settings.JWT_ALGORITHM
    )
    return encoded_jwt


# Scope of a token that can only show one storyboard's teleprompter
DISPLAY_TOKEN_SCOPE = "teleprompter:display"


def create_display_token(username: str, storyboard_id: int) -> str:
    """Create a short-lived token that only opens this storyboard's teleprompter display."""
    return create_access_token(
        {"sub": username, "scope": DISPLAY_TOKEN_SCOPE, "storyboard_id": storyboard_id},
        expires_delta=timedelta(hours=settings.TELEPROMPTER_DISPLAY_TOKEN_HOURS),
    )


def is_scoped_token(payload: dict) -> bool:
    """True for limited tokens (such as display tokens) that full API endpoints must refuse."""
    return payload.get("scope") is not None


def token_can_read_teleprompter(payload: dict, storyboard_id: int) -> bool:
    """Full tokens may read any teleprompter; display tokens only their own storyboard's."""
    if not is_scoped_token(payload):
        return True
    return payload.get("scope") == DISPLAY_TOKEN_SCOPE and payload.get("storyboard_id") == storyboard_id


def decode_access_token(token: str) -> Optional[dict]:
    """
    Decode a JWT access token.
    
    Args:
        token: JWT token to decode
        
    Returns:
        Decoded token data or None if invalid
    """
    try:
        payload = jwt.decode(
            token, 
            settings.JWT_SECRET_KEY, 
            algorithms=[settings.JWT_ALGORITHM]
        )
        return payload
    except JWTError:
        return None
