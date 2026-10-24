"""
Pydantic schemas for personal API tokens.
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ApiTokenCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100, description="What the token is for, e.g. 'Claude MCP'")


class ApiTokenResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    prefix: str
    created_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None


class ApiTokenCreated(ApiTokenResponse):
    """The new token, including the secret, which is never shown again."""
    token: str


class ApiTokenListResponse(BaseModel):
    tokens: List[ApiTokenResponse]
