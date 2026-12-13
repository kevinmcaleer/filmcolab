"""
Required mentions (issue #458): a sponsor's or client's product name, link
or phrase that must appear in the publish pack (description, blog post,
social posts), checked before publishing.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class PublishRequirement(Base):
    __tablename__ = "publish_requirements"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    mention = Column(String(300), nullable=False)    # the words or link that must appear
    places = Column(JSON, nullable=False)            # document kinds it must appear in
    note = Column(Text, nullable=True)               # e.g. "first two lines", "from the sponsor brief"
    added_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="publish_requirements")
