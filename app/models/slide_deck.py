"""
A project's slides (epic #451, issue #445): one deck per project, kept as the
slide markdown pykeynote reads, exactly as typed, with earlier versions.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class SlideDeck(Base):
    """A project's slides as markdown: slides split by ---, notes after ???."""
    __tablename__ = "slide_decks"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, unique=True)
    markdown = Column(Text, nullable=False, default="")
    # Who saved it last, so the version it becomes is credited
    saved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    saved_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    # The style the deck is downloaded in (issue #447): "builtin:<key>" or "style:<id>";
    # NULL is the project owner's default
    style_ref = Column(String(40), nullable=True)

    storyboard = relationship("Storyboard", back_populates="slide_deck")
    saver = relationship("User", foreign_keys=[saved_by])
    versions = relationship("SlideDeckVersion", back_populates="deck", cascade="all, delete-orphan",
                            order_by="SlideDeckVersion.created_at.desc()")


class SlideDeckVersion(Base):
    """The slides as they were before a save changed them."""
    __tablename__ = "slide_deck_versions"

    id = Column(Integer, primary_key=True, index=True)
    deck_id = Column(Integer, ForeignKey("slide_decks.id", ondelete="CASCADE"), nullable=False, index=True)
    markdown = Column(Text, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    deck = relationship("SlideDeck", back_populates="versions")
    user = relationship("User")


class SlideStyle(Base):
    """A person's slide style (issue #447): a transition and builds for every slide of a deck."""
    __tablename__ = "slide_styles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    # {"transition": {...} | null, "title_build": {...} | null, "subtitle_build", "body_build", "image_build"}
    settings = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
