"""
Where a project's scenes start in a cut (issue #250).

Scenes show as chapters on the review player's scrub bar. Until an editor
places a scene, its start is estimated from the storyboard's planned
running time (see ``app.services.cut_chapters``). Placing one stores its
start here, as a frame on the cut's own video anchor (``video_note``).
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class CutSceneMarker(Base):
    """A scene's start in a cut, placed by an editor."""
    __tablename__ = "cut_scene_markers"
    __table_args__ = (UniqueConstraint("cut_id", "card_id", name="uq_cut_scene_markers_cut_card"),)

    id = Column(Integer, primary_key=True, index=True)
    cut_id = Column(Integer, ForeignKey("cuts.id", ondelete="CASCADE"), nullable=False, index=True)
    card_id = Column(Integer, ForeignKey("cards.id", ondelete="CASCADE"), nullable=False)
    start_frame = Column(Integer, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    cut = relationship("Cut", back_populates="scene_markers")
