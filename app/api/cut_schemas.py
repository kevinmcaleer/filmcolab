"""
Schemas for review cuts (issue #236).
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

ALLOWED_VIDEO_EXTENSIONS = (".mp4", ".mov", ".m4v")


class CutCreate(BaseModel):
    """Start an upload: the file's name and size, before any bytes are sent."""
    filename: str = Field(..., min_length=1, max_length=255)
    size: int = Field(..., gt=0)
    content_type: str = Field("", max_length=100)
    title: Optional[str] = Field(None, max_length=255)


class CutUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)


class CutResponse(BaseModel):
    """A cut, with media URLs once it is ready to play."""
    id: int
    storyboard_id: int
    title: str
    original_filename: str
    status: str
    progress: int
    error: Optional[str] = None
    size_bytes: int
    received_bytes: int
    chunk_size: int
    fps_num: Optional[int] = None
    fps_den: Optional[int] = None
    frame_count: Optional[int] = None
    duration_seconds: Optional[float] = None
    start_timecode: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    filmstrip_frames: Optional[int] = None
    filmstrip_interval: Optional[float] = None
    proxy_url: Optional[str] = None
    poster_url: Optional[str] = None
    filmstrip_url: Optional[str] = None
    uploaded_by: Optional[str] = None
    created_at: Optional[datetime] = None
    open_notes: int = 0
