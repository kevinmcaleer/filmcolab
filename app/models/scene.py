"""
Scene models.
"""
from sqlalchemy import Column, Integer, String, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class Scene(Base):
    """Scene model (grouping of cards)."""
    __tablename__ = "scenes"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"), nullable=False)
    title = Column(String(255), nullable=False)
    description = Column(Text)
    position = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    storyboard = relationship("Storyboard", back_populates="scenes")
    scene_cards = relationship("SceneCard", back_populates="scene", cascade="all, delete-orphan")


class SceneCard(Base):
    """Scene-Card mapping (cards within scenes)."""
    __tablename__ = "scene_cards"

    id = Column(Integer, primary_key=True, index=True)
    scene_id = Column(Integer, ForeignKey("scenes.id"), nullable=False)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    position = Column(Integer, nullable=False)

    # Relationships
    scene = relationship("Scene", back_populates="scene_cards")
