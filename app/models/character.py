"""
Character and Actor models.
"""
from sqlalchemy import UniqueConstraint, JSON, Boolean, false, Column, Integer, String, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class Character(Base):
    """Character model."""
    __tablename__ = "characters"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"))
    name = Column(String(255), nullable=False)
    description = Column(Text)
    character_notes = Column(Text)
    # Added because the script names them, and not edited since: removed when
    # the script stops naming them (issue #328)
    from_script = Column(Boolean, nullable=False, default=False, server_default=false())
    # Other names merged into this one, such as "Bob" for Robert (issue #355)
    aliases = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="characters")
    storyboard = relationship("Storyboard", back_populates="characters")
    character_actors = relationship("CharacterActor", back_populates="character", cascade="all, delete-orphan")
    card_cast = relationship("CardCast", back_populates="character", cascade="all, delete-orphan")


class Actor(Base):
    """Actor model."""
    __tablename__ = "actors"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    name = Column(String(255), nullable=False)
    contact_info = Column(Text)
    notes = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="actors")
    character_actors = relationship("CharacterActor", back_populates="actor", cascade="all, delete-orphan")


class CharacterActor(Base):
    """Character-Actor mapping."""
    __tablename__ = "character_actors"

    id = Column(Integer, primary_key=True, index=True)
    character_id = Column(Integer, ForeignKey("characters.id"), nullable=False)
    actor_id = Column(Integer, ForeignKey("actors.id"), nullable=False)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"), nullable=False)

    # Relationships
    character = relationship("Character", back_populates="character_actors")
    actor = relationship("Actor", back_populates="character_actors")


class CardCast(Base):
    """Card cast (characters in specific cards)."""
    __tablename__ = "card_cast"
    __table_args__ = (UniqueConstraint("card_id", "character_id", name="uq_card_cast_card_character"),)

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    character_id = Column(Integer, ForeignKey("characters.id"), nullable=False)

    # Relationships
    card = relationship("Card", back_populates="cast")
    character = relationship("Character", back_populates="card_cast")
