"""
Card schemas for API validation.
"""
from datetime import datetime
from typing import Literal, Optional, List
from pydantic import field_validator, BaseModel, Field, computed_field, model_serializer

from app.services.placeholder_layers import PlaceholderConfig
from app.services.shot_kinds import shot_kind, shot_kind_label
from app.services.script_characters import speakers as shot_speakers
# Where a shot is: planned, filmed, pickup, edited or cut (issues #199, #385)
from app.services.shot_status import ShotStatus
from app.services.card_pictures import picture_url as signed_picture_url


# One layer of a shot's picture, as the layer editor saves it (issue 378). The
# page draws the layers (shot_thumbnails.js); the server only keeps them, so
# an art name it has never heard of is kept too and simply draws nothing.
ThumbnailSlot = Literal["setting", "subject", "props", "screen", "text", "badge"]
THUMBNAIL_NAME = "^[a-z][a-z0-9_]{0,31}$"
MAX_THUMBNAIL_LAYERS = 12


class ThumbnailLayer(BaseModel):
    """A drawing in one slot of a shot's picture, with where and how big it is."""
    slot: ThumbnailSlot
    art: str = Field(..., pattern=THUMBNAIL_NAME)
    hidden: Optional[bool] = None
    from_title: Optional[bool] = None
    text: Optional[str] = Field(None, max_length=60)
    kind: Optional[str] = Field(None, pattern=THUMBNAIL_NAME)
    horizon: Optional[str] = Field(None, pattern=THUMBNAIL_NAME)
    framing: Optional[str] = Field(None, pattern=THUMBNAIL_NAME)
    side: Optional[str] = Field(None, pattern=THUMBNAIL_NAME)
    size: Optional[str] = Field(None, pattern=THUMBNAIL_NAME)
    count: Optional[int] = Field(None, ge=1, le=4)
    x: Optional[float] = Field(None, ge=-1000, le=1000)
    y: Optional[float] = Field(None, ge=-1000, le=1000)
    left: Optional[float] = Field(None, ge=-1000, le=1000)
    right: Optional[float] = Field(None, ge=-1000, le=1000)
    scale: Optional[float] = Field(None, gt=0, le=10)

    @model_serializer(mode="wrap")
    def without_unset(self, handler):
        """Only what the layer says: a setting has no text, a text has no size."""
        return {key: value for key, value in handler(self).items() if value is not None}


class CardThumbnail(PlaceholderConfig):
    """A card's own thumbnail: the old settings, and the layers when set in the layer editor."""
    layers: Optional[List[ThumbnailLayer]] = Field(None, max_length=MAX_THUMBNAIL_LAYERS)


# The pastels a shot card can wear (issue #22); tokens --fc-color-shot-<name>
SHOT_COLOURS = ("rose", "peach", "lemon", "mint", "aqua", "sky", "lavender", "sand")
ShotColour = Literal[SHOT_COLOURS]


class CardBase(BaseModel):
    """Base card schema."""
    title: str = Field(..., min_length=1, max_length=255)
    markdown_content: Optional[str] = None
    card_type: str = Field(default="scene", pattern="^(scene|shot|note)$")
    parent_card_id: Optional[int] = None
    duration: Optional[int] = Field(None, description="Duration in seconds")
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None
    placeholder_config: Optional[CardThumbnail] = None
    colour: Optional[ShotColour] = None


class CardCreate(CardBase):
    """Card creation schema."""
    position: Optional[int] = None


class CardUpdate(BaseModel):
    """Card update schema."""
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    markdown_content: Optional[str] = None
    card_type: Optional[str] = Field(None, pattern="^(scene|shot|note)$")
    parent_card_id: Optional[int] = None
    duration: Optional[int] = None
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None
    # Send null to go back to the picture drawn from camera_direction
    placeholder_config: Optional[CardThumbnail] = None
    shot_status: Optional[ShotStatus] = None
    # Sent fields are set, so null clears the note
    shoot_note: Optional[str] = Field(None, max_length=2000)
    # Sent fields are set, so null takes the colour off
    colour: Optional[ShotColour] = None


class CardReorder(BaseModel):
    """Card reorder schema."""
    new_position: int = Field(..., ge=0)


class CardInsert(CardBase):
    """Card insert schema."""
    insert_after_card_id: int


class CardResponse(CardBase):
    """Card response schema."""
    id: int
    storyboard_id: int
    position: int
    created_at: datetime
    updated_at: datetime
    shot_status: str = "planned"
    shoot_note: Optional[str] = None
    # When the shot was last marked Filmed (issue #616)
    filmed_at: Optional[datetime] = None
    # Your own picture (issue #329); the key stays on the server, the page gets a signed link
    picture_key: Optional[str] = Field(None, exclude=True)
    picture_width: Optional[int] = None
    picture_height: Optional[int] = None

    @computed_field
    @property
    def shot_kind(self) -> Optional[str]:
        """What the `!` line asks for, such as talking_head or wide (issue #325)."""
        return shot_kind(self.camera_direction)

    @computed_field
    @property
    def shot_kind_label(self) -> Optional[str]:
        """The kind as people read it, such as "Talking head" (Final Cut panel's shot list)."""
        return shot_kind_label(self.camera_direction)

    @computed_field
    @property
    def speakers(self) -> List[str]:
        """Who speaks in the shot, from its `@NAME` cues (Final Cut panel's shot list)."""
        return shot_speakers(self.markdown_content)

    @computed_field
    @property
    def picture_url(self) -> Optional[str]:
        """A link to the shot's own picture, or None for the drawn one."""
        return signed_picture_url(self.picture_key)
    
    class Config:
        from_attributes = True


class CardListResponse(BaseModel):
    """
    Card list response. total counts every card in the storyboard; with
    page_size the list holds one page of them, otherwise all of them.
    """
    cards: List[CardResponse]
    total: int
    page: int = 1
    page_size: Optional[int] = None


class SceneWithShots(BaseModel):
    """Scene with its child shots for hierarchical response."""
    id: int
    storyboard_id: int
    card_type: str
    title: str
    position: int
    markdown_content: Optional[str] = None
    duration: Optional[int] = None
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None
    placeholder_config: Optional[CardThumbnail] = None
    created_at: datetime
    updated_at: datetime
    shots: List[CardResponse] = []
    # Story beats written in the scene's section of the script (`// Beat: Hook`)
    beats: List[str] = []
    is_collapsed: bool = False
    picture_key: Optional[str] = Field(None, exclude=True)
    picture_width: Optional[int] = None
    picture_height: Optional[int] = None

    @computed_field
    @property
    def picture_url(self) -> Optional[str]:
        """A link to the scene's own picture, or None for the drawn one."""
        return signed_picture_url(self.picture_key)

    class Config:
        from_attributes = True


class HierarchicalCardsResponse(BaseModel):
    """Hierarchical cards response with scenes containing shots."""
    scenes: List[SceneWithShots]
    total_scenes: int
    total_shots: int
    # The reader's speed, else the project owner's (issue 333): the teleprompter starts there
    words_per_minute: Optional[int] = None


class CardMoveRequest(BaseModel):
    """Request to move a shot to a different scene."""
    new_parent_card_id: int = Field(..., description="ID of the scene to move the shot to")
    new_position: Optional[int] = Field(None, description="Position within the new scene")


class ScenesReorderRequest(BaseModel):
    """Request to reorder scenes."""
    scene_order: List[int] = Field(..., description="Ordered list of scene IDs")


class CardReorderWithParent(BaseModel):
    """Card reorder schema with optional parent change."""
    new_position: int = Field(..., ge=0)
    new_parent_card_id: Optional[int] = Field(None, description="New parent scene ID for cross-scene moves")


# Card Image schemas
class CardImageCreate(BaseModel):
    """Card image creation schema."""
    image_url: str = Field(..., max_length=500)

    @field_validator("image_url")
    @classmethod
    def web_or_app_path(cls, value: str) -> str:
        """An http(s) address or a path on this site, never javascript: or data: (#61)."""
        if value.startswith(("https://", "http://")) or (value.startswith("/") and not value.startswith("//")):
            return value
        raise ValueError("Use an http(s) address or a path that starts with /")
    is_placeholder: bool = True
    position: int = 0


class CardImageResponse(BaseModel):
    """Card image response schema."""
    id: int
    card_id: int
    image_url: str
    is_placeholder: bool
    position: int
    created_at: datetime
    
    class Config:
        from_attributes = True
