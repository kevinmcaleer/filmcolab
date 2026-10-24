"""
Personal API token endpoints (Issue #80).

Tokens are managed from a signed-in session only: an API token can call the
rest of the API but cannot list, create or revoke tokens.
"""
import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models import get_db, User, ApiToken
from app.api.api_token_schemas import (
    ApiTokenCreate, ApiTokenCreated, ApiTokenListResponse, ApiTokenResponse,
)
from app.api.dependencies import get_session_user
from app.services.api_tokens import (
    MAX_TOKENS_PER_USER, active_token_count, create_api_token, revoke_api_token,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth/tokens", tags=["api tokens"])


@router.get("", response_model=ApiTokenListResponse)
async def list_tokens(
    current_user: User = Depends(get_session_user),
    db: Session = Depends(get_db)
):
    """The user's tokens, newest first, without their secrets."""
    tokens = db.query(ApiToken).filter(
        ApiToken.user_id == current_user.id
    ).order_by(ApiToken.id.desc()).all()
    return {"tokens": tokens}


@router.post("", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
async def create_token(
    data: ApiTokenCreate,
    current_user: User = Depends(get_session_user),
    db: Session = Depends(get_db)
):
    """Create a token. The response is the only time the token is shown."""
    if active_token_count(db, current_user) >= MAX_TOKENS_PER_USER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can have at most {MAX_TOKENS_PER_USER} active tokens. Revoke one first."
        )
    row, token = create_api_token(db, current_user, data.name.strip())
    return {**ApiTokenResponse.model_validate(row).model_dump(), "token": token}


@router.delete("/{token_id}", response_model=ApiTokenResponse)
async def revoke_token(
    token_id: int,
    current_user: User = Depends(get_session_user),
    db: Session = Depends(get_db)
):
    """Revoke a token; requests using it fail from now on."""
    row = revoke_api_token(db, current_user, token_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")
    return row
