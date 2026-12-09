"""
Schemas for review links and guest reviewers (issue #237).
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, EmailStr, Field

from app.api.cut_schemas import CutResponse


class ReviewLinkCreate(BaseModel):
    """A new review link: who it is for, and optional expiry and password."""
    label: str = Field("", max_length=255)
    expires_in_days: Optional[int] = Field(None, ge=1, le=365)
    password: Optional[str] = Field(None, max_length=128)


class ReviewLinkEmail(BaseModel):
    email: EmailStr
    message: str = Field("", max_length=2000)


class ReviewerSummary(BaseModel):
    name: str
    email: str
    created_at: Optional[datetime] = None
    last_seen_at: Optional[datetime] = None


class ReviewLinkResponse(BaseModel):
    """A review link as its editors see it."""
    id: int
    cut_id: int
    label: str
    url: str
    has_password: bool
    expires_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    created_by: Optional[str] = None
    reviewers: List[ReviewerSummary] = []


class ReviewLinkList(BaseModel):
    links: List[ReviewLinkResponse]
    email_enabled: bool


class GuestJoin(BaseModel):
    """What a client gives the first time they open a review link."""
    name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    password: Optional[str] = Field(None, max_length=128)


class GuestReviewerInfo(BaseModel):
    name: str
    email: str


class ReviewSession(BaseModel):
    """
    What the review page shows. Until the client has given their name (and
    the password, if there is one) only the cut's title is shared.
    """
    title: str
    needs_password: bool
    reviewer: Optional[GuestReviewerInfo] = None
    cut: Optional[CutResponse] = None
