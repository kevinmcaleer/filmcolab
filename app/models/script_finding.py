"""
Script checks (issue #457): review notes and fact checks on the lines of the
script they are about, and the impact score whose verdict holds the Publish
stage's agent steps.
"""
from sqlalchemy import Boolean, JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import false, func

from app.models.database import Base


class ScriptFinding(Base):
    """One review note or fact check, pinned to the script by the text it quotes."""
    __tablename__ = "script_findings"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(12), nullable=False)            # review or fact_check
    pass_number = Column(Integer, nullable=False, default=1, server_default="1")
    quote = Column(Text, nullable=False, default="", server_default="")   # the script text it is about
    finding = Column(Text, nullable=False)
    severity = Column(String(10), nullable=True)         # high, medium or low (reviews)
    category = Column(String(20), nullable=True)         # what the coach checked: hook, pacing, clarity ... (issue #626)
    rule = Column(Text, nullable=True)                   # the channel rule a coach note came from, as it read then (#627)
    verdict = Column(String(40), nullable=True)          # a fact check's verdict, as the checker wrote it
    source = Column(Text, nullable=True)                 # where a fact check found it
    suggestion = Column(Text, nullable=True)             # a rewrite to consider
    status = Column(String(10), nullable=False, default="open", server_default="open")
    reason = Column(Text, nullable=True)                 # why it was dismissed
    written_by = Column(String(120), nullable=True)
    written_source = Column(String(12), nullable=True)   # person, assistant or agent
    written_model = Column(String(80), nullable=True)    # the model, when the coach wrote it
    script_saved_at = Column(DateTime(timezone=True), nullable=True)   # the script it was written against
    closed_by = Column(String(120), nullable=True)
    closed_at = Column(DateTime(timezone=True), nullable=True)
    closed_script_saved_at = Column(DateTime(timezone=True), nullable=True)  # the script that closed it
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="script_findings")


class ImpactScore(Base):
    """An impact score; the newest is the project's. A Revise verdict holds Publish until cleared or re-scored."""
    __tablename__ = "impact_scores"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    overall = Column(Integer, nullable=True)             # 0 to 100
    verdict = Column(String(10), nullable=False)         # ship or revise
    dimensions = Column(JSON, nullable=True)             # [{name, score, weight, note}]
    summary = Column(Text, nullable=True)
    written_by = Column(String(120), nullable=True)
    written_source = Column(String(12), nullable=True)
    written_model = Column(String(80), nullable=True)    # the model, when the coach scored it
    # Advice only: a Revise from the in-app coach does not hold the Publish steps (issue #626)
    advisory = Column(Boolean, nullable=False, default=False, server_default=false())
    cleared_by = Column(String(120), nullable=True)      # the person who let a Revise through
    cleared_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="impact_scores")
