"""
Card schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field, computed_field

from app.services.placeholder_layers import PlaceholderConfig
from app.services.shot_kinds import shot_kind
# Where a shot is: planned, filmed, pickup, edited or cut (issues #199, #385)
from app.services.shot_status import ShotStatus


class CardBase(BaseModel):
    """Base card schema."""
    title: str = Field(..., min_length=1, max_length=255)
    markdown_content: Optional[str] = None
    card_type: str = Field(default="scene", pattern="^(scene|shot|note)$")
    parent_card_id: Optional[int] = None
    duration: Optional[int] = Field(None, description="Duration in seconds")
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None
    placeholder_config: Optional[PlaceholderConfig] = None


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
    placeholder_config: Optional[PlaceholderConfig] = None
    shot_status: Optional[ShotStatus] = None
    # Sent fields are set, so null clears the note
    shoot_note: Optional[str] = Field(None, max_length=2000)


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

    @computed_field
    @property
    def shot_kind(self) -> Optional[str]:
        """What the `!` line asks for, such as talking_head or wide (issue #325)."""
        return shot_kind(self.camera_direction)
    
    class Config:
        from_attributes = True


class CardListResponse(BaseModel):
    """Card list response."""
    cards: List[CardResponse]
    total: int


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
    placeholder_config: Optional[PlaceholderConfig] = None
    created_at: datetime
    updated_at: datetime
    shots: List[CardResponse] = []
    is_collapsed: bool = False

    class Config:
        from_attributes = True


class HierarchicalCardsResponse(BaseModel):
    """Hierarchical cards response with scenes containing shots."""
    scenes: List[SceneWithShots]
    total_scenes: int
    total_shots: int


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
    image_url: str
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
