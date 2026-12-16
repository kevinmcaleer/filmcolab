"""
Comment model for storyboard discussions.

A comment can be pinned to a passage of the script: a selection, a word or a
line. ``anchor_from``/``anchor_to`` are character offsets into the editor's
markdown and ``quote`` is the text that was there, so the editor can find the
passage again after the script changes. A comment with an empty quote is on
the whole storyboard. Replies point at their thread's first comment with
``parent_id`` and share its pin.

A reply can be the AI coach's answer to the thread: ``ai_model`` names the
model that wrote it and ``user_id`` is the person who asked, on whose own AI
account it ran. ``suggestion`` is the rewrite it offers for the pinned words.
"""
from sqlalchemy import Column, Float, Integer, String, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship, backref
from sqlalchemy.sql import func

from app.models.database import Base


class Comment(Base):
    """Comment model for storyboard discussions."""
    __tablename__ = "comments"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    parent_id = Column(Integer, ForeignKey("comments.id", ondelete="CASCADE"), nullable=True, index=True)
    content = Column(Text, nullable=False)
    anchor_from = Column(Integer, nullable=False, default=0, server_default="0")
    anchor_to = Column(Integer, nullable=False, default=0, server_default="0")
    quote = Column(Text, nullable=False, default="", server_default="")
    # A comment at a point of the edit (issue #211): the shot under the
    # playhead, the offset into it, the playhead itself and the sequence name
    card_id = Column(Integer, ForeignKey("cards.id", ondelete="SET NULL"), nullable=True, index=True)
    offset_seconds = Column(Float, nullable=True)
    sequence_seconds = Column(Float, nullable=True)
    sequence_name = Column(String(255), nullable=True)
    # Set on a reply the AI coach wrote: the model's name, and its rewrite if it gave one
    ai_model = Column(String(120), nullable=True)
    suggestion = Column(Text, nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    resolved_by = Column(String(50), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    storyboard = relationship("Storyboard", back_populates="comments")
    user = relationship("User", back_populates="comments")
    replies = relationship(
        "Comment",
        cascade="all, delete-orphan",
        order_by="Comment.created_at",
        backref=backref("parent", remote_side=[id]),
    )
