"""
Schemas for review cuts (issue #236).
"""
from datetime import datetime
from typing import List, Optional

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
    is_final: bool = False


class CutFinal(BaseModel):
    """Mark a cut as the project's final one, or unmark it (issue #438)."""
    final: bool = True


class SectionLengthResponse(BaseModel):
    card_id: int
    title: str
    colour: int
    planned_seconds: int
    real_seconds: float
    placed: bool


class YouTubeChapterResponse(BaseModel):
    card_id: int
    scene_title: str
    title: str
    start_seconds: int
    placed: bool
    skip: bool


class FinalCutReportResponse(BaseModel):
    """The final cut's real length against the plan."""
    cut_id: int
    title: str
    real_seconds: float
    target_seconds: Optional[int] = None
    planned_seconds: int
    words: int
    measured_words_per_minute: Optional[int] = None
    words_per_minute: int
    suggest_words_per_minute: Optional[int] = None
    all_placed: bool
    sections: List[SectionLengthResponse] = []
    chapters: List[YouTubeChapterResponse] = []
    chapters_text: str = ""
    chapter_problems: List[str] = []
    can_edit: bool = False


class ChapterEdit(BaseModel):
    """Rename a YouTube chapter (empty goes back to the scene's name) or leave it out (issue #439)."""
    title: Optional[str] = Field(None, max_length=100)
    skip: Optional[bool] = None
