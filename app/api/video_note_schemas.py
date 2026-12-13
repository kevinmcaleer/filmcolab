"""
Schemas for notes on a cut (issue #239), and the video anchor other features reuse.
"""
from datetime import datetime
from typing import List, Literal, Optional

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


class FramePoint(BaseModel):
    """
    Where on the picture a note points, as fractions of its width and height
    from the top left (0 to 1), so it holds at any size. Both or neither.
    """
    pos_x: Optional[float] = Field(None, ge=0, le=1)
    pos_y: Optional[float] = Field(None, ge=0, le=1)

    @model_validator(mode="after")
    def check_pair(self):
        if (self.pos_x is None) != (self.pos_y is None):
            raise ValueError("pos_x and pos_y go together")
        return self


class VideoNoteCreate(VideoAnchor, FramePoint):
    note_type: VideoNoteType = VideoNoteType.GENERAL
    content: str = Field(..., min_length=1, max_length=5000)
    # A note to self (#433); ignored for guests
    only_me: bool = False


class VideoNoteReply(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


class VideoNoteResolve(BaseModel):
    resolution: Literal["done", "wont_do"]


class VideoNoteResponse(BaseModel):
    id: int
    cut_id: int
    start_frame: int
    end_frame: Optional[int] = None
    pos_x: Optional[float] = None
    pos_y: Optional[float] = None
    note_type: VideoNoteType
    content: str
    author_name: str
    # Only editors see reviewers' emails
    author_email: Optional[str] = None
    author_kind: str  # "member" or "guest"
    mine: bool = False
    only_me: bool = False
    created_at: Optional[datetime] = None
    # Replies and status (#243)
    parent_id: Optional[int] = None
    status: str = "open"  # open, done or wont_do
    resolved_at: Optional[datetime] = None
    resolved_by: Optional[str] = None
    confirmed_at: Optional[datetime] = None
    confirmed_by: Optional[str] = None
    replies: List["VideoNoteResponse"] = []
