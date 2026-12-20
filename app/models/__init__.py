"""
Models package - SQLAlchemy ORM models.
"""
from app.models.database import Base, get_db, engine, SessionLocal
from app.models.user import User, Account, AccountType, EmailVerificationToken
from app.models.storyboard import Storyboard, StoryboardCollaborator, CollaborationRole
from app.models.card import Card, CardImage, CardType
from app.models.character import Character, Actor, CharacterActor, CardCast
from app.models.production import Location, CardLocation, Prop, CardProp
from app.models.export import ExportHistory
from app.models.comment import Comment
from app.models.teleprompter import TeleprompterPairing
from app.models.folder import ProjectFolder
from app.models.api_token import ApiToken
from app.models.invitation import StoryboardInvitation
from app.models.published_video import PublishedVideo
from app.models.video_stats import ChannelLearnings, JobRun, VideoChange, VideoStat
from app.models.cut import Cut, CutStatus
from app.models.review import ReviewLink, GuestReviewer
from app.models.video_note import VideoNote, VideoNoteResolution, VideoNoteType
from app.models.cut_chapter import CutSceneMarker
from app.models.cut_transcript import CutTranscript
from app.models.cut_short import CutShort
from app.models.stage import ProjectStageChange
from app.models.workflow import WorkflowTemplate, ProjectStep
from app.models.script_version import ScriptVersion
from app.models.slide_deck import SlideDeck, SlideDeckVersion, SlideStyle

from app.models.sequence_shot_start import SequenceShotStart
from app.models.footage_summary import FootageSummary
from app.models.script_template import ScriptTemplate
from app.models.project_user_state import ProjectUserState
from app.models.project_document import ProjectDocument, ProjectDocumentVersion
from app.models.creative_direction import ChannelProfile, CreativeDecision, CreativeDirection
from app.models.script_finding import ImpactScore, ScriptFinding
from app.models.ai import AiProviderKey, AiSettings, AiUsage
from app.models.publish_requirement import PublishRequirement
from app.models.quick_note import QuickNote
from app.models.build_item import BuildItem
from app.models.schedule import ScheduleTemplate
from app.models.idea import Idea

__all__ = [
    # Database
    "Base",
    "get_db",
    "engine",
    "SessionLocal",
    # User
    "User",
    "Account",
    "AccountType",
    "EmailVerificationToken",
    "ProjectUserState",
    # Storyboard
    "Storyboard",
    "ScriptVersion",
    "ProjectDocument",
    "ProjectDocumentVersion",
    "CreativeDirection",
    "CreativeDecision",
    "ScriptFinding",
    # AI on a user's own account
    "AiProviderKey",
    "AiSettings",
    "AiUsage",
    "ImpactScore",
    "PublishRequirement",
    "QuickNote",
    "BuildItem",
    "ScheduleTemplate",
    "ChannelProfile",
    "Idea",
    "SlideDeck",
    "SlideDeckVersion",
    "SlideStyle",

    "SequenceShotStart",
    "FootageSummary",
    "PublishedVideo",
    "VideoStat",
    "JobRun",
    "VideoChange",
    "ChannelLearnings",
    "ProjectStageChange",
    "WorkflowTemplate",
    "ScriptTemplate",
    "ProjectStep",
    "StoryboardCollaborator",
    "CollaborationRole",
    "StoryboardInvitation",
    # Card
    "Card",
    "CardImage",
    "CardType",
    # Character & Actor
    "Character",
    "Actor",
    "CharacterActor",
    "CardCast",
    # Production
    "Location",
    "CardLocation",
    "Prop",
    "CardProp",
    # Scene
    # Export
    "ExportHistory",
    # Comment
    "Comment",
    # Teleprompter
    "TeleprompterPairing",
    # Project folders
    "ProjectFolder",
    # API tokens
    "ApiToken",
    # Review cuts
    "Cut",
    "CutStatus",
    "ReviewLink",
    "GuestReviewer",
    "VideoNote",
    "VideoNoteType",
    "VideoNoteResolution",
    "CutSceneMarker",
    "CutTranscript",
    "CutShort",
]
