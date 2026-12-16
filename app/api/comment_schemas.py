"""
Comment schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field, model_validator


class CommentBase(BaseModel):
    """Base comment schema."""
    content: str = Field(..., min_length=1)


class CommentCreate(CommentBase):
    """
    Comment creation schema.

    A new thread can be pinned to the script passage ``anchor_from``..``anchor_to``
    whose text is ``quote``; with no quote it is on the whole storyboard. A reply
    names its thread with ``parent_id`` and is not pinned itself.
    """
    parent_id: Optional[int] = None
    anchor_from: int = Field(0, ge=0)
    anchor_to: int = Field(0, ge=0)
    quote: str = Field("", max_length=2000)
    # A comment at the playhead (issue #211): the shot, the offset into it,
    # the playhead's time in the sequence, and the sequence's name
    card_id: Optional[int] = None
    offset_seconds: Optional[float] = Field(None, ge=0, le=86400)
    sequence_seconds: Optional[float] = Field(None, ge=0, le=86400)
    sequence_name: Optional[str] = Field(None, max_length=255)

    @model_validator(mode="after")
    def check_range(self):
        if self.anchor_to < self.anchor_from:
            raise ValueError("anchor_to must not be before anchor_from")
        return self


class CommentUpdate(BaseModel):
    """Comment update schema."""
    content: Optional[str] = Field(None, min_length=1)


class AnchorUpdate(BaseModel):
    """Where a thread's passage is now, after the script was edited."""
    id: int
    anchor_from: int = Field(..., ge=0)
    anchor_to: int = Field(..., ge=0)

    @model_validator(mode="after")
    def check_range(self):
        if self.anchor_to < self.anchor_from:
            raise ValueError("anchor_to must not be before anchor_from")
        return self


class AnchorsUpdate(BaseModel):
    """A batch of moved pins."""
    anchors: List[AnchorUpdate] = Field(..., max_length=500)


class CommentResponse(CommentBase):
    """Comment response schema. Threads carry their replies."""
    id: int
    storyboard_id: int
    user_id: int
    username: str
    parent_id: Optional[int] = None
    anchor_from: int = 0
    anchor_to: int = 0
    quote: str = ""
    card_id: Optional[int] = None
    offset_seconds: Optional[float] = None
    sequence_seconds: Optional[float] = None
    sequence_name: Optional[str] = None
    resolved: bool = False
    resolved_at: Optional[datetime] = None
    resolved_by: Optional[str] = None
    # A reply by the AI coach: the model that wrote it and the rewrite it offers
    ai_model: Optional[str] = None
    suggestion: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    replies: List["CommentResponse"] = []

    class Config:
        from_attributes = True


class CommentListResponse(BaseModel):
    """Comment list response: the threads, each with its replies."""
    comments: List[CommentResponse]
    total: int
