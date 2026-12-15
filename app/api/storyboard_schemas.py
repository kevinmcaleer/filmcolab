"""
Storyboard schemas for API validation.
"""
import re
from datetime import date, datetime
from typing import Dict, Literal, Optional, List, get_args
from pydantic import BaseModel, Field, field_validator

# The workflow stages, in order (issue #197; #161 lists the first six)
ProjectStage = Literal["develop", "script", "storyboard", "build", "rehearse", "shoot", "edit", "publish", "learn"]
STAGES = get_args(ProjectStage)

VideoFormat = Literal["tutorial", "review", "build", "explainer", "walkthrough", "showcase", "other"]

# A project holds at most this many tags, each at most TAG_LENGTH characters
MAX_TAGS = 20
TAG_LENGTH = 40

# The fields that describe what kind of video a project is (issue #196)
VIDEO_ATTRIBUTES = ("video_format", "series", "tags", "target_seconds", "hook_style", "target_publish_date",
                    "writing_style", "build_stage")


def clean_tags(tags: Optional[List[str]]) -> Optional[List[str]]:
    """Trimmed tags without blanks or repeats (ignoring case), in the order given."""
    if tags is None:
        return None
    seen, cleaned = set(), []
    for tag in tags:
        tag = " ".join(str(tag).split())[:TAG_LENGTH]
        if tag and tag.lower() not in seen:
            seen.add(tag.lower())
            cleaned.append(tag)
    if len(cleaned) > MAX_TAGS:
        raise ValueError(f"A project can have at most {MAX_TAGS} tags")
    return cleaned


class VideoAttributes(BaseModel):
    """What kind of video a project is: all optional, and null clears one."""
    video_format: Optional[VideoFormat] = None
    series: Optional[str] = Field(None, max_length=120)
    tags: Optional[List[str]] = None
    target_seconds: Optional[int] = Field(None, ge=1, le=36000)
    hook_style: Optional[str] = Field(None, max_length=120)
    target_publish_date: Optional[date] = None
    # Film or YouTube words and menus in the editor (issue #325); null uses the owner's default
    writing_style: Optional[Literal["film", "youtube"]] = None
    # The optional Build stage (issue #460); null follows the format (on for build videos)
    build_stage: Optional[bool] = None

    @field_validator("series", "hook_style", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value or None

    @field_validator("video_format", "writing_style", mode="before")
    @classmethod
    def blank_format_is_none(cls, value):
        return value or None

    @field_validator("tags")
    @classmethod
    def tidy_tags(cls, value):
        return clean_tags(value)


BREAKDOWN_GROUPS = ("parts", "tools", "software", "props", "wardrobe", "vehicles", "animals", "set")
# The words a tag line starts with, and other comment lines the script reads: none can name a category
RESERVED_CATEGORY_NAMES = {
    "part", "parts", "prop", "props", "tool", "tools", "software", "wardrobe", "vehicle", "vehicles",
    "animal", "animals", "set", "title", "style", "note", "notes", "link", "links", "b-roll", "b roll", "broll",
    "on screen", "on-screen", "on screen text", "duration", "location", "locations", "resources", "host",
    "description", "http", "https", "todo", "beat", "beats",
}
OWN_CATEGORY_NAME = r"^[A-Za-z0-9][A-Za-z0-9 '&+-]{0,23}$"
MAX_OWN_CATEGORIES = 12


def category_key(name: str) -> str:
    return " ".join(str(name).lower().split())


class OwnCategory(BaseModel):
    """A category of the project's own for things in the script (issue #362)."""
    name: str
    # One of the eight scene colours
    colour: int = Field(1, ge=1, le=8)

    @field_validator("name")
    @classmethod
    def tidy_name(cls, value):
        name = " ".join(str(value).split())
        if not re.match(OWN_CATEGORY_NAME, name):
            raise ValueError("A category name is up to 24 letters, numbers and spaces")
        if category_key(name) in RESERVED_CATEGORY_NAMES:
            raise ValueError("That name is already used by the script")
        return name
# A breakdown holds at most this many decisions of each kind
MAX_BREAKDOWN_CHOICES = 500
BREAKDOWN_NAME_LENGTH = 120


class BreakdownChoices(BaseModel):
    """What was decided about the things the script breakdown found (issue #359)."""
    # Things not to suggest again, by the name they were found under, in lower case
    dismissed: List[str] = Field(default_factory=list, max_length=MAX_BREAKDOWN_CHOICES)
    # A better name for a thing; two things given the same name are shown as one
    names: Dict[str, str] = Field(default_factory=dict, max_length=MAX_BREAKDOWN_CHOICES)
    # The group a thing was moved to: a built-in one, or "own:" and the key of one of the project's own
    groups: Dict[str, str] = Field(default_factory=dict, max_length=MAX_BREAKDOWN_CHOICES)
    # The project's own categories, and the built-in ones it shows or hides against its
    # writing style's usual set (issue #362). An own category is hidden as "own:" and its key.
    own: List[OwnCategory] = Field(default_factory=list, max_length=MAX_OWN_CATEGORIES)
    show: List[str] = Field(default_factory=list, max_length=20)
    hide: List[str] = Field(default_factory=list, max_length=40)

    @field_validator("groups")
    @classmethod
    def known_groups(cls, value):
        for group in value.values():
            if group not in BREAKDOWN_GROUPS and not (group.startswith("own:") and 4 < len(group) <= 40):
                raise ValueError("Unknown group")
        return value

    @field_validator("own")
    @classmethod
    def one_of_each(cls, value):
        seen = set()
        for category in value:
            if category_key(category.name) in seen:
                raise ValueError("Two categories have the same name")
            seen.add(category_key(category.name))
        return value

    @field_validator("show")
    @classmethod
    def tidy_show(cls, value):
        return sorted({kind for kind in value if kind in BREAKDOWN_GROUPS})

    @field_validator("hide")
    @classmethod
    def tidy_hide(cls, value):
        return sorted({kind for kind in value if kind in BREAKDOWN_GROUPS or (kind.startswith("own:") and 4 < len(kind) <= 40)})

    @field_validator("dismissed")
    @classmethod
    def tidy_dismissed(cls, value):
        return sorted({" ".join(str(key).lower().split())[:BREAKDOWN_NAME_LENGTH] for key in value} - {""})

    @field_validator("names")
    @classmethod
    def tidy_names(cls, value):
        return {
            " ".join(str(key).lower().split())[:BREAKDOWN_NAME_LENGTH]: " ".join(str(name).split())[:BREAKDOWN_NAME_LENGTH]
            for key, name in value.items() if str(key).strip() and str(name).strip()
        }


class StoryboardBase(VideoAttributes):
    """Base storyboard schema."""
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None
    is_public: bool = False


class StoryboardCreate(StoryboardBase):
    """Storyboard creation schema. A new project starts in Script unless a stage is given."""
    stage: Optional[ProjectStage] = None
    # A script template's key (issue #321): "tutorial" or a person's own "mine-3"; none is a blank script
    template: Optional[str] = Field(None, max_length=40)
    # One of your own folders to start it in (issue #474); none is the root
    folder_id: Optional[int] = None


class StoryboardUpdate(VideoAttributes):
    """Storyboard update schema. Video attributes that are sent are set, so null clears one."""
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None
    is_public: Optional[bool] = None
    # The owner's folder; send null to move it back to the root
    folder_id: Optional[int] = None
    # The shot drawn as the cover on the project's tile; null goes back to automatic (issue #479)
    cover_card_id: Optional[int] = None
    # The script breakdown's dismissed, renamed and moved things (issue #359); editors may save it
    breakdown_choices: Optional[BreakdownChoices] = None


class TileVideo(BaseModel):
    """The main published video, as a project tile shows it."""
    video_id: str
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    url: str


class CoverShot(BaseModel):
    """A shot a project tile can draw as its cover: what shot_thumbnails.js reads."""
    id: int
    title: Optional[str] = None
    camera_direction: Optional[str] = None
    markdown_content: Optional[str] = None
    placeholder_config: Optional[dict] = None


class StoryboardResponse(StoryboardBase):
    """Storyboard response schema."""
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime
    # The current user's role on it (owner, editor or viewer), so the client
    # knows whether to offer owner-only actions such as rename and delete
    role: Optional[str] = None
    # Someone else has access, or has been invited: the page then offers the
    # Comments tab (issue #374). Filled in when one project is read.
    shared: bool = False
    # The notes in the script's `// Notes` block (issue #27). Filled in when one project is read.
    script_notes: Optional[str] = None
    stage: str = "script"
    # The owner's reading speed, for script timings (issue #326)
    words_per_minute: Optional[int] = None
    # The style the editor uses: the project's, the owner's default or told from the script (issue #325)
    effective_writing_style: Optional[str] = None
    archived_at: Optional[datetime] = None
    # What was decided about the script breakdown (issue #359)
    breakdown_choices: Optional[BreakdownChoices] = None
    # The owner's folder, or None at the root (always None for shared storyboards)
    folder_id: Optional[int] = None
    # Its place among the projects of its folder, the episode order of a series (issue #482)
    series_position: Optional[int] = None
    # The colour of the series it is filed in, for its cover; None outside a series (issue #480)
    series_colour: Optional[int] = None
    # What the project chooser shows on a tile (only the list fills these in):
    # shots in each scene, in scene order; the running time in seconds; and
    # when the project or any of its shots was last changed
    scene_shots: Optional[List[int]] = None
    duration_seconds: Optional[int] = None
    edited_at: Optional[datetime] = None
    # The project's main published video, for the tile (only the list fills it in)
    main_video: Optional[TileVideo] = None
    # The working title from the creative direction, when set (issue #455; only the list fills it in)
    working_title: Optional[str] = None
    # Shots filmed (filmed or edited) and shots edited, for progress (only the list fills these in)
    shots_filmed: Optional[int] = None
    shots_edited: Optional[int] = None
    # The current user's own pin and last-opened time (issue #478; only the list and pin fill these in)
    pinned: bool = False
    opened_at: Optional[datetime] = None
    # The shot chosen as the cover, and the shots a tile can draw its cover
    # from: the chosen one first, then the first few (issue #479; only the list fills cover_shots in)
    cover_card_id: Optional[int] = None
    cover_shots: Optional[List[CoverShot]] = None
    # Workflow steps finished and shown (issue #198; only the list fills these in)
    steps_done: Optional[int] = None
    steps_total: Optional[int] = None
    # Schedule (issue #459): the embargo, and the due date of the stage it is in and whether that has passed
    embargo_until: Optional[datetime] = None
    embargo_note: Optional[str] = None
    stage_due: Optional[date] = None
    stage_late: bool = False
    # Whether the project has the Build stage, by its choice or its format (issue #460)
    has_build_stage: bool = False

    class Config:
        from_attributes = True


class PinChange(BaseModel):
    """Pin a project to the top of your own projects page, or unpin it."""
    pinned: bool


class StageChange(BaseModel):
    """Move a project to another workflow stage."""
    stage: ProjectStage


class StageChangeResponse(BaseModel):
    """One move between stages, with who made it and when."""
    id: int
    storyboard_id: int
    from_stage: Optional[str] = None
    to_stage: str
    changed_by: Optional[int] = None
    changed_at: datetime

    class Config:
        from_attributes = True


class StageHistoryResponse(BaseModel):
    changes: List[StageChangeResponse]


class PlanLimits(BaseModel):
    """Plan limits info."""
    account_type: str
    storyboard_limit: int  # -1 means unlimited
    storyboard_count: int
    can_create: bool
    upgrade_message: Optional[str] = None


class StoryboardListResponse(BaseModel):
    """Storyboard list response."""
    storyboards: List[StoryboardResponse]
    total: int
    page: int
    page_size: int
    plan: PlanLimits


class ProjectOrder(BaseModel):
    """One folder's projects in the order they should show (issue #482); null is
    no folder. A project listed that was elsewhere is filed here."""
    folder_id: Optional[int] = None
    storyboard_ids: List[int] = Field(..., min_length=1, max_length=500)
