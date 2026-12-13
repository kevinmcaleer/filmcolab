"""
Storyboard and collaboration models.
"""
from sqlalchemy import UniqueConstraint, Boolean, Column, Date, Integer, JSON, String, DateTime, Text, Enum, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
import enum

from app.models.database import Base


class CollaborationRole(str, enum.Enum):
    """Collaboration role enumeration."""
    OWNER = "owner"
    EDITOR = "editor"
    VIEWER = "viewer"


class Storyboard(Base):
    """Storyboard model."""
    __tablename__ = "storyboards"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text)
    notes = Column(Text)
    is_public = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    last_accessed_at = Column(DateTime(timezone=True), server_default=func.now())
    # Set when the owner archives it: hidden from the project chooser by default
    archived_at = Column(DateTime(timezone=True), nullable=True)
    # The owner's folder on the project chooser; NULL means the root
    folder_id = Column(Integer, ForeignKey("project_folders.id", ondelete="SET NULL"), nullable=True, index=True)

    # Where it comes among the projects of its folder: the episode order of a
    # series (issue #482). NULL until it is first ordered: such projects come last.
    series_position = Column(Integer, nullable=True)

    # The shot drawn as the project's cover on its tile (issue #479). A card id
    # with no constraint: a shot that has gone is treated as no choice.
    cover_card_id = Column(Integer, nullable=True)

    # What kind of video it is, so videos can be grouped and compared (all optional)
    video_format = Column(String(20), nullable=True)  # VideoFormat in app/api/storyboard_schemas.py
    series = Column(String(120), nullable=True)
    tags = Column(JSON, nullable=True)  # list of topic tags
    target_seconds = Column(Integer, nullable=True)
    hook_style = Column(String(120), nullable=True)
    target_publish_date = Column(Date, nullable=True)
    # Schedule (issue #459): due dates per stage when they were fixed by hand
    # or kept when the publish date moved (else they follow the owner's
    # schedule template), and an embargo with a note
    stage_dues = Column(JSON, nullable=True)          # {"script": "2026-12-01", ...}
    embargo_until = Column(DateTime(timezone=True), nullable=True)
    embargo_note = Column(Text, nullable=True)
    # An optional Build stage between Storyboard and Rehearse (issue #460):
    # NULL follows the format (on for build videos), true or false is the project's choice
    build_stage = Column(Boolean, nullable=True)
    # Where the video is in the workflow: ProjectStage in app/api/storyboard_schemas.py
    stage = Column(String(20), nullable=False, default="script", server_default="script", index=True)
    # The script exactly as typed: the source of truth for scenes and shots (#295).
    # NULL until it is next saved; until then it is built from the cards.
    script_markdown = Column(Text, nullable=True)
    # Who saved script_markdown last, so the version it becomes is credited (#300)
    script_saved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    script_saved_at = Column(DateTime(timezone=True), nullable=True)
    # Film or YouTube words and menus in the editor (issue #325); NULL means the owner's default
    writing_style = Column(String(10), nullable=True)
    # Names found in capitals that the owner deleted, so they are not found again (issue #355)
    dismissed_characters = Column(JSON, nullable=True)
    # YouTube chapter names and scenes left out, by scene card id (#439): {"12": {"title": "...", "skip": true}}
    chapter_edits = Column(JSON, nullable=True)
    # What the owner decided about the script breakdown (issue #359):
    # {"dismissed": [key], "names": {key: name}, "groups": {key: group}}
    breakdown_choices = Column(JSON, nullable=True)

    # Relationships
    owner = relationship("User", back_populates="storyboards", foreign_keys=[user_id])
    folder = relationship("ProjectFolder")

    @property
    def series_colour(self):
        """The colour of the series the project is filed in, if it is in one (issue #480)."""
        series = self.folder.series_folder if self.folder else None
        return series.colour if series else None

    @property
    def has_build_stage(self) -> bool:
        """The project's choice, else on for build videos (issue #460)."""
        from app.services.build_stage import has_build_stage
        return has_build_stage(self)

    @property
    def words_per_minute(self) -> int:
        """The owner's reading speed: every script timing in the project uses it (issue #326)."""
        from app.services.script_parser import DEFAULT_WORDS_PER_MINUTE
        return (self.owner.words_per_minute if self.owner else None) or DEFAULT_WORDS_PER_MINUTE

    @property
    def effective_writing_style(self) -> str:
        """Film or YouTube: the project's choice, else its owner's default, else
        told from the script, where a scene heading with INT. or EXT. means Film (issue #325)."""
        from app.services.writing_style import resolve_writing_style
        return resolve_writing_style(self)
    collaborators = relationship("StoryboardCollaborator", back_populates="storyboard", cascade="all, delete-orphan")
    cards = relationship("Card", back_populates="storyboard", cascade="all, delete-orphan")
    scenes = relationship("Scene", back_populates="storyboard", cascade="all, delete-orphan")
    characters = relationship("Character", back_populates="storyboard", cascade="all, delete-orphan")
    exports = relationship("ExportHistory", back_populates="storyboard", cascade="all, delete-orphan")
    comments = relationship("Comment", back_populates="storyboard", cascade="all, delete-orphan")
    teleprompter_pairings = relationship("TeleprompterPairing", back_populates="storyboard", cascade="all, delete-orphan")
    invitations = relationship("StoryboardInvitation", back_populates="storyboard", cascade="all, delete-orphan")
    published_videos = relationship("PublishedVideo", back_populates="storyboard", cascade="all, delete-orphan")
    cuts = relationship("Cut", back_populates="storyboard", cascade="all, delete-orphan")
    stage_changes = relationship("ProjectStageChange", back_populates="storyboard", cascade="all, delete-orphan")
    script_versions = relationship("ScriptVersion", back_populates="storyboard", cascade="all, delete-orphan",
                                   order_by="ScriptVersion.created_at.desc()")
    # The project's slides, if it has any (issue #445)
    slide_deck = relationship("SlideDeck", back_populates="storyboard", uselist=False, cascade="all, delete-orphan")
    # Each person's pin and last-opened time (issue #478)
    documents = relationship("ProjectDocument", back_populates="storyboard", cascade="all, delete-orphan")
    creative_direction = relationship("CreativeDirection", back_populates="storyboard", uselist=False,
                                      cascade="all, delete-orphan")
    creative_decisions = relationship("CreativeDecision", back_populates="storyboard", cascade="all, delete-orphan",
                                      order_by="CreativeDecision.decided_at, CreativeDecision.id")
    # Review notes, fact checks and impact scores (issue #457)
    script_findings = relationship("ScriptFinding", back_populates="storyboard", cascade="all, delete-orphan",
                                   order_by="ScriptFinding.id")
    impact_scores = relationship("ImpactScore", back_populates="storyboard", cascade="all, delete-orphan",
                                 order_by="ImpactScore.created_at.desc(), ImpactScore.id.desc()")
    # A sponsor's or client's required mentions (issue #458)
    # Needed for the video against nice to have, on the Build page (issue #460)
    build_items = relationship("BuildItem", back_populates="storyboard", cascade="all, delete-orphan",
                               order_by="BuildItem.position")
    publish_requirements = relationship("PublishRequirement", back_populates="storyboard",
                                        cascade="all, delete-orphan", order_by="PublishRequirement.id")
    # Notes jotted while building or filming (issue #456)
    quick_notes = relationship("QuickNote", back_populates="storyboard", cascade="all, delete-orphan",
                               order_by="QuickNote.id")
    user_states = relationship("ProjectUserState", back_populates="storyboard", cascade="all, delete-orphan")
    workflow_steps = relationship("ProjectStep", back_populates="storyboard", cascade="all, delete-orphan",
                                  order_by="ProjectStep.position")


class StoryboardCollaborator(Base):
    """Storyboard collaborator model."""
    __tablename__ = "storyboard_collaborators"
    __table_args__ = (
        UniqueConstraint("storyboard_id", "user_id", name="uq_storyboard_collaborators_storyboard_user"),
    )

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(Enum(CollaborationRole), nullable=False, default=CollaborationRole.VIEWER)
    invited_by = Column(Integer, ForeignKey("users.id"))
    invited_at = Column(DateTime(timezone=True), server_default=func.now())
    accepted_at = Column(DateTime(timezone=True))

    # Relationships
    storyboard = relationship("Storyboard", back_populates="collaborators")
    user = relationship("User", back_populates="collaborations", foreign_keys=[user_id])
