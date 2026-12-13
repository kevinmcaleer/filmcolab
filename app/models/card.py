"""
Card models.
"""
from sqlalchemy import Column, Integer, String, DateTime, Text, Enum, ForeignKey, Boolean, JSON
from sqlalchemy.orm import relationship, backref
from sqlalchemy.sql import func
import enum

from app.models.database import Base


class CardType(str, enum.Enum):
    """Card type enumeration."""
    SCENE = "scene"
    SHOT = "shot"
    NOTE = "note"


class Card(Base):
    """Card model representing scenes or shots."""
    __tablename__ = "cards"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"), nullable=False)
    card_type = Column(Enum(CardType), nullable=False, default=CardType.SCENE)
    parent_card_id = Column(Integer, ForeignKey("cards.id"))
    position = Column(Integer, nullable=False)
    title = Column(String(255), nullable=False)
    markdown_content = Column(Text)
    duration = Column(Integer)  # Duration in seconds
    camera_direction = Column(Text)
    dialogue = Column(Text)
    placeholder_config = Column(JSON)  # PlaceholderConfig; null = picture from camera_direction
    # Shots only: planned, filmed or edited (issue #199), and a note from the shoot (the good take...)
    shot_status = Column(String(10), nullable=False, default="planned", server_default="planned")
    shoot_note = Column(Text)
    # A pastel a person gives the shot card to organise the storyboard (issue #22):
    # one of SHOT_COLOURS in app/api/card_schemas.py, or NULL for none
    colour = Column(String(16))
    # Your own picture in place of the drawn thumbnail (issue #329): where it is
    # kept in the media storage, its size in bytes (for storage per plan) and pixels
    picture_key = Column(String(255))
    picture_bytes = Column(Integer)
    picture_width = Column(Integer)
    picture_height = Column(Integer)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    storyboard = relationship("Storyboard", back_populates="cards")
    # Deleting a scene deletes its shots (no delete-orphan: shots are re-parented by column)
    parent_card = relationship("Card", remote_side=[id], backref=backref("child_cards", cascade="all"))
    images = relationship("CardImage", back_populates="card", cascade="all, delete-orphan")
    cast = relationship("CardCast", back_populates="card", cascade="all, delete-orphan")
    locations = relationship("CardLocation", back_populates="card", cascade="all, delete-orphan")
    props = relationship("CardProp", back_populates="card", cascade="all, delete-orphan")
    versions = relationship("CardVersion", back_populates="card", cascade="all, delete-orphan")
    comments = relationship("CardComment", back_populates="card", cascade="all, delete-orphan")


class CardImage(Base):
    """Card image model."""
    __tablename__ = "card_images"

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False, index=True)
    image_url = Column(String(500), nullable=False)
    is_placeholder = Column(Boolean, default=True)
    position = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Relationships
    card = relationship("Card", back_populates="images")


class CardVersion(Base):
    """Card version history (Premium/Pro feature)."""
    __tablename__ = "card_versions"

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    version_number = Column(Integer, nullable=False)
    title = Column(String(255))
    description = Column(Text)
    markdown_content = Column(Text)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Relationships
    card = relationship("Card", back_populates="versions")


class CardComment(Base):
    """Card comment model (Pro feature)."""
    __tablename__ = "card_comments"

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    comment_text = Column(Text, nullable=False)
    parent_comment_id = Column(Integer, ForeignKey("card_comments.id"))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    card = relationship("Card", back_populates="comments")
    parent_comment = relationship("CardComment", remote_side=[id], backref="replies")
