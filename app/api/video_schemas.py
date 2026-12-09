"""
Schemas for the published videos linked to a project (issue #201).
"""
from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, field_validator

VideoKind = Literal["main", "short", "live"]


class TypedDetails(BaseModel):
    """Details typed by hand, used when the lookup fails or is wrong."""
    title: Optional[str] = Field(None, max_length=255)
    thumbnail_url: Optional[str] = Field(None, max_length=500)
    published_at: Optional[datetime] = None
    duration_seconds: Optional[int] = Field(None, ge=1, le=86400)

    @field_validator("title", "thumbnail_url", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value or None

    @field_validator("thumbnail_url")
    @classmethod
    def https_only(cls, value):
        if value and not value.startswith("https://"):
            raise ValueError("The thumbnail must be an https:// link")
        return value


class VideoLink(TypedDetails):
    """Link a video by its URL or id. Without a kind, the URL decides (a /shorts/ link is a short)."""
    url: str = Field(..., min_length=1, max_length=500)
    kind: Optional[VideoKind] = None
    is_main: Optional[bool] = None


class VideoUpdate(TypedDetails):
    """Change a linked video; fields that are sent are set, so null clears a typed detail."""
    kind: Optional[VideoKind] = None
    is_main: Optional[bool] = None


class VideoResponse(BaseModel):
    id: int
    storyboard_id: int
    platform: str
    video_id: str
    kind: str
    is_main: bool
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    published_at: Optional[datetime] = None
    duration_seconds: Optional[int] = None
    linked_by: Optional[int] = None
    created_at: Optional[datetime] = None
    # The link that opens it on YouTube
    url: str = ""

    class Config:
        from_attributes = True


class VideoListResponse(BaseModel):
    videos: List[VideoResponse]
