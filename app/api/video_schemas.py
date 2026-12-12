"""
Schemas for the published videos linked to a project (issue #201).
"""
from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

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


class VideoStatValues(BaseModel):
    """Numbers typed for a day; fields that are sent are set, so null clears one."""
    views: Optional[int] = Field(None, ge=0)
    watch_minutes: Optional[int] = Field(None, ge=0)
    avg_view_seconds: Optional[int] = Field(None, ge=0, le=86400)
    avg_view_percent: Optional[float] = Field(None, ge=0, le=1000)
    likes: Optional[int] = Field(None, ge=0)
    comments: Optional[int] = Field(None, ge=0)
    subscribers_gained: Optional[int] = None
    impressions: Optional[int] = Field(None, ge=0)
    ctr_percent: Optional[float] = Field(None, ge=0, le=100)


class VideoStatDay(VideoStatValues):
    model_config = ConfigDict(from_attributes=True)

    day: date
    source: str


class VideoChangeCreate(BaseModel):
    """Log a title or thumbnail change by hand. `after` is the new title, or a link to the new thumbnail."""
    field: Literal["title", "thumbnail"]
    after: Optional[str] = Field(None, max_length=500)
    day: Optional[date] = None
    note: Optional[str] = Field(None, max_length=500)

    @field_validator("after", "note", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value or None


class VideoChangeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    day: date
    field: str
    before: Optional[str] = None
    after: Optional[str] = None
    source: str
    note: Optional[str] = None
    # Views a day in the week before and the week after, where stored numbers allow
    views_per_day_before: Optional[float] = None
    views_per_day_after: Optional[float] = None


class VideoStatsResponse(BaseModel):
    video_id: int
    published_at: Optional[datetime] = None
    days: List[VideoStatDay]
    # The numbers at 24 hours, 7 days and 28 days after publishing, or null
    milestones: Dict[str, Optional[VideoStatDay]]
    # Whether public counts can be fetched (a YouTube API key is set)
    can_fetch: bool
    # Title and thumbnail changes, oldest first (issue #207)
    changes: List[VideoChangeResponse] = []


class VideoStatsImport(BaseModel):
    """A YouTube Studio CSV export as text; `day` is used when the file has no dates."""
    csv: str = Field(..., min_length=1, max_length=2_000_000)
    day: Optional[date] = None


class VideoStatsImported(BaseModel):
    imported: int
    first_day: date
    last_day: date
