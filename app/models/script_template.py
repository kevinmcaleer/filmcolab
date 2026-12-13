"""
Script templates (issue #321): a person's own starting shape for a video,
saved from one of their projects. FilmColab's own templates are files in
app/script_templates/ and are not stored.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.models.database import Base


class ScriptTemplate(Base):
    __tablename__ = "script_templates"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    # The script without its `// Title:` line: a new project puts its own title first
    markdown = Column(Text, nullable=False)
    video_format = Column(String(20), nullable=True)
    hook_style = Column(String(120), nullable=True)
    target_seconds = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
