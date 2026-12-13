"""
Project documents (issue #454): the brief, research, outline and the rest of
a video's notes, one per kind (any number of plain notes), each with its
earlier versions and who or what wrote it.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class ProjectDocument(Base):
    """One markdown document on a project."""
    __tablename__ = "project_documents"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(30), nullable=False, default="note", server_default="note")
    title = Column(String(200), nullable=False)
    position = Column(Integer, nullable=False, default=0, server_default="0")
    markdown = Column(Text, nullable=False, default="", server_default="")
    # draft while being written, done once the creator is happy with it
    status = Column(String(10), nullable=False, default="draft", server_default="draft")
    # A person's name, an API token's name ("your assistant") or an in-app agent's name
    updated_by = Column(String(120), nullable=True)
    # person, assistant (over the API or MCP) or agent (FilmColab's own)
    updated_source = Column(String(10), nullable=True)
    updated_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="documents")
    versions = relationship("ProjectDocumentVersion", back_populates="document", cascade="all, delete-orphan",
                            order_by="ProjectDocumentVersion.created_at.desc(), ProjectDocumentVersion.id.desc()")


class ProjectDocumentVersion(Base):
    """A document as it was before a save changed it."""
    __tablename__ = "project_document_versions"

    id = Column(Integer, primary_key=True, index=True)
    document_id = Column(Integer, ForeignKey("project_documents.id", ondelete="CASCADE"), nullable=False, index=True)
    markdown = Column(Text, nullable=False)
    written_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    document = relationship("ProjectDocument", back_populates="versions")
