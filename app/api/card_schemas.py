"""
Card schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


class CardBase(BaseModel):
    """Base card schema."""
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    markdown_content: Optional[str] = None
    card_type: str = Field(default="scene", pattern="^(scene|shot|note)$")
    parent_card_id: Optional[int] = None
    duration: Optional[int] = Field(None, description="Duration in seconds")
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None


class CardCreate(CardBase):
    """Card creation schema."""
    position: Optional[int] = None


class CardUpdate(BaseModel):
    """Card update schema."""
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    markdown_content: Optional[str] = None
    card_type: Optional[str] = Field(None, pattern="^(scene|shot|note)$")
    parent_card_id: Optional[int] = None
    duration: Optional[int] = None
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None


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
    
    class Config:
        from_attributes = True


class CardListResponse(BaseModel):
    """Card list response."""
    cards: List[CardResponse]
    total: int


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
