"""
Authentication dependencies for FastAPI endpoints.
"""
import logging
from typing import Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.models import get_db, User, Account, AccountType
from app.services.auth import decode_access_token, is_scoped_token, token_can_read_teleprompter, token_version_matches
from app.services.api_tokens import is_api_token, user_for_api_token

logger = logging.getLogger(__name__)

security = HTTPBearer()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> User:
    """
    Get the current authenticated user from a JWT or a personal API token.
    
    Args:
        credentials: HTTP Bearer token
        db: Database session
        
    Returns:
        Current user
        
    Raises:
        HTTPException: If token is invalid or user not found
    """
    if is_api_token(credentials.credentials):
        return _active_user_from_api_token(credentials.credentials, db)

    payload = _decode_or_401(credentials.credentials)

    if is_scoped_token(payload):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This token can only show a teleprompter"
        )

    return _active_user_from_payload(payload, db)


async def get_teleprompter_reader(
    storyboard_id: int,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> User:
    """
    Get the user for an endpoint the teleprompter display reads.

    Accepts a full access token, or a display token issued for this storyboard
    by phone pairing. The storyboard access check still applies to the user.
    """
    if is_api_token(credentials.credentials):
        return _active_user_from_api_token(credentials.credentials, db)

    payload = _decode_or_401(credentials.credentials)

    if not token_can_read_teleprompter(payload, storyboard_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This token is for another storyboard's teleprompter"
        )

    return _active_user_from_payload(payload, db)


async def get_session_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> User:
    """
    Get the user from a login session (JWT) only.

    Used where an API token must not be enough, such as creating more tokens,
    so a token handed to an agent cannot mint or revoke others.
    """
    if is_api_token(credentials.credentials):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Sign in to manage API tokens"
        )
    return await get_current_user(credentials, db)


def _active_user_from_api_token(token: str, db: Session) -> User:
    """Look up the active user a personal API token belongs to."""
    user = user_for_api_token(db, token)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or revoked API token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user"
        )
    return user


def _decode_or_401(token: str) -> dict:
    """Decode a bearer token or refuse the request."""
    payload = decode_access_token(token)
    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


def _active_user_from_payload(payload: dict, db: Session) -> User:
    """Look up the active user a token was issued to."""
    username: str = payload.get("sub")
    if username is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    user = db.query(User).filter(User.username == username).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    if not token_version_matches(payload, user):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="You were logged out. Log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user"
        )
    
    return user


async def get_current_active_user(
    current_user: User = Depends(get_current_user)
) -> User:
    """Get current active user."""
    return current_user


def require_account_type(*allowed_types: AccountType):
    """
    Decorator to require specific account types for API endpoints.
    
    Usage:
        @router.get("/premium-feature")
        async def premium_endpoint(
            user: User = Depends(require_account_type(AccountType.PREMIUM, AccountType.PRO))
        ):
            ...
    
    Args:
        allowed_types: Account types that are allowed to access the endpoint
        
    Returns:
        Dependency function
    """
    async def check_account_type(
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db)
    ) -> User:
        """Check if user's account type is allowed."""
        account = db.query(Account).filter(Account.user_id == current_user.id).first()
        
        if not account:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No account found"
            )
        
        if account.account_type not in allowed_types:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This feature requires {' or '.join([t.value for t in allowed_types])} account"
            )
        
        logger.info(f"User {current_user.id} accessed endpoint with {account.account_type.value} account")
        return current_user
    
    return check_account_type


async def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db)
) -> Optional[User]:
    """
    Get the current user if authenticated, None otherwise.
    Used for endpoints that work with or without authentication.
    
    Args:
        credentials: HTTP Bearer token (optional)
        db: Database session
        
    Returns:
        Current user or None
    """
    if not credentials:
        return None
    
    try:
        return await get_current_user(credentials, db)
    except HTTPException:
        return None
