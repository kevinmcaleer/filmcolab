"""
Schemas for notes on a cut (issue #239), and the video anchor other features reuse.
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, model_validator

from app.models import VideoNoteType


class VideoAnchor(BaseModel):
    """
    A moment or stretch of a cut: frames from 0 at the cut's start, at its
    frame rate. ``end_frame`` is inclusive, or null for a single frame.
    """
    start_frame: int = Field(..., ge=0)
    end_frame: Optional[int] = Field(None, ge=0)

    @model_validator(mode="after")
    def check_range(self):
        if self.end_frame is not None and self.end_frame < self.start_frame:
            raise ValueError("end_frame must not be before start_frame")
        if self.end_frame == self.start_frame:
            self.end_frame = None
        return self


class VideoNoteCreate(VideoAnchor):
    note_type: VideoNoteType = VideoNoteType.GENERAL
    content: str = Field(..., min_length=1, max_length=5000)


class VideoNoteResponse(BaseModel):
    id: int
    cut_id: int
    start_frame: int
    end_frame: Optional[int] = None
    note_type: VideoNoteType
    content: str
    author_name: str
    # Only editors see reviewers' emails
    author_email: Optional[str] = None
    author_kind: str  # "member" or "guest"
    mine: bool = False
    created_at: Optional[datetime] = None
