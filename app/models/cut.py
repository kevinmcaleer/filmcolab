"""
Cut model: a video uploaded to a project for review (epic #252).

A cut arrives in chunks (``received_bytes`` of ``size_bytes``), then a
background job makes a web proxy, a poster frame and a filmstrip sprite and
reads the frame rate, frame count and start timecode. The ``*_key`` columns
name files in the media storage (local volume, S3 or R2).
"""
import enum

from sqlalchemy import BigInteger, Boolean, Column, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import false, func

from app.models.database import Base


class CutStatus(str, enum.Enum):
    """Where a cut is between upload and playback."""
    UPLOADING = "uploading"
    PROCESSING = "processing"
    READY = "ready"
    FAILED = "failed"


class Cut(Base):
    """A video file uploaded to a project."""
    __tablename__ = "cuts"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    uploaded_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    title = Column(String(255), nullable=False)
    original_filename = Column(String(255), nullable=False)
    content_type = Column(String(100), nullable=False, default="", server_default="")
    status = Column(Enum(CutStatus), nullable=False, default=CutStatus.UPLOADING)
    progress = Column(Integer, nullable=False, default=0, server_default="0")
    error = Column(Text, nullable=True)
    size_bytes = Column(BigInteger, nullable=False)
    received_bytes = Column(BigInteger, nullable=False, default=0, server_default="0")
    # Frame rate as a fraction, such as 30000/1001 for 29.97
    fps_num = Column(Integer, nullable=True)
    fps_den = Column(Integer, nullable=True)
    frame_count = Column(Integer, nullable=True)
    duration_seconds = Column(Float, nullable=True)
    start_timecode = Column(String(16), nullable=True)
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    source_key = Column(String(255), nullable=True)
    proxy_key = Column(String(255), nullable=True)
    poster_key = Column(String(255), nullable=True)
    filmstrip_key = Column(String(255), nullable=True)
    # The filmstrip is one row of frames, one every ``filmstrip_interval`` seconds
    filmstrip_frames = Column(Integer, nullable=True)
    filmstrip_interval = Column(Float, nullable=True)
    # The finished video's cut, one per project (issue #438)
    is_final = Column(Boolean, nullable=False, default=False, server_default=false())
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    storyboard = relationship("Storyboard", back_populates="cuts")
    uploader = relationship("User")
    review_links = relationship("ReviewLink", back_populates="cut", cascade="all, delete-orphan")
    notes = relationship("VideoNote", back_populates="cut", cascade="all, delete-orphan")
    scene_markers = relationship("CutSceneMarker", back_populates="cut", cascade="all, delete-orphan")
    transcript = relationship("CutTranscript", back_populates="cut", uselist=False, cascade="all, delete-orphan")
    shorts = relationship("CutShort", back_populates="cut", cascade="all, delete-orphan",
                          order_by="CutShort.start_frame")
