"""
Notes on a cut at a frame or over a range of frames (epic #252, issue #239).

**The video anchor.** A note is pinned to footage by ``cut_id``,
``start_frame`` and ``end_frame``: frames counted from 0 at the start of the
cut, at the cut's own frame rate (``fps_num/fps_den``). ``end_frame`` is
null for a note on one frame and inclusive for a range. Timecode is never
stored; it is ``start_timecode`` plus the frame, so it is always right for
the cut. Other features that pin something to a moment in a video (the Final
Cut companion's playhead comments in #211, markers in #241) use this anchor.

A note's author is a project member (``user_id``) or a guest reviewer from a
review link (``guest_reviewer_id``). The name and email are copied onto the
note, so notes keep their author if a link is deleted.

A note may also point at a spot on the picture (``pos_x``, ``pos_y``: 0 to
1 across and down), where the player draws it as a callout on the frame.
"""
import enum

from sqlalchemy import Column, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class VideoNoteType(str, enum.Enum):
    """What a note asks for. Each type has an icon and colour in the player."""
    BLUR = "blur"
    CUT = "cut"
    AUDIO = "audio"
    COLOUR = "colour"
    TEXT = "text"
    GENERAL = "general"


class VideoNote(Base):
    """A note on a cut, at a frame or over a range."""
    __tablename__ = "video_notes"

    id = Column(Integer, primary_key=True, index=True)
    cut_id = Column(Integer, ForeignKey("cuts.id", ondelete="CASCADE"), nullable=False, index=True)
    start_frame = Column(Integer, nullable=False)
    end_frame = Column(Integer, nullable=True)
    # Where on the picture the note points: fractions of width and height from the top left
    pos_x = Column(Float, nullable=True)
    pos_y = Column(Float, nullable=True)
    note_type = Column(Enum(VideoNoteType), nullable=False, default=VideoNoteType.GENERAL)
    content = Column(Text, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    guest_reviewer_id = Column(Integer, ForeignKey("guest_reviewers.id", ondelete="SET NULL"), nullable=True, index=True)
    author_name = Column(String(100), nullable=False)
    author_email = Column(String(255), nullable=False, default="", server_default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    cut = relationship("Cut", back_populates="notes")
    user = relationship("User")
    guest_reviewer = relationship("GuestReviewer")
