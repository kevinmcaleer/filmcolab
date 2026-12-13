"""
Location and Prop models.
"""
from sqlalchemy import UniqueConstraint, Column, Integer, String, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class Location(Base):
    """Location model."""
    __tablename__ = "locations"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    name = Column(String(255), nullable=False)
    address = Column(Text)
    description = Column(Text)
    notes = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="locations")
    card_locations = relationship("CardLocation", back_populates="location", cascade="all, delete-orphan")


class CardLocation(Base):
    """Card-Location mapping."""
    __tablename__ = "card_locations"
    __table_args__ = (UniqueConstraint("card_id", "location_id", name="uq_card_locations_card_location"),)

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    location_id = Column(Integer, ForeignKey("locations.id"), nullable=False)

    # Relationships
    card = relationship("Card", back_populates="locations")
    location = relationship("Location", back_populates="card_locations")


class Prop(Base):
    """Prop model."""
    __tablename__ = "props"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text)
    notes = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="props")
    card_props = relationship("CardProp", back_populates="prop", cascade="all, delete-orphan")


class CardProp(Base):
    """Card-Prop mapping."""
    __tablename__ = "card_props"
    __table_args__ = (UniqueConstraint("card_id", "prop_id", name="uq_card_props_card_prop"),)

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False)
    prop_id = Column(Integer, ForeignKey("props.id"), nullable=False)
    quantity = Column(Integer, default=1)

    # Relationships
    card = relationship("Card", back_populates="props")
    prop = relationship("Prop", back_populates="card_props")
