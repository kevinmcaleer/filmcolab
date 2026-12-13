"""
Character schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field, field_validator


class CharacterBase(BaseModel):
    """Base character schema."""
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    character_notes: Optional[str] = None


class CharacterCreate(CharacterBase):
    """Character creation schema."""
    pass


class CharacterUpdate(BaseModel):
    """Character update schema."""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    character_notes: Optional[str] = None


class CharacterResponse(CharacterBase):
    """Character response schema."""
    id: int
    storyboard_id: Optional[int]
    user_id: int
    # Added by the script and not edited since (issue #328); and names merged into it (#355)
    from_script: bool = False
    aliases: List[str] = []

    @field_validator("aliases", mode="before")
    @classmethod
    def no_aliases_is_empty(cls, value):
        return value or []
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class CharacterMerge(BaseModel):
    """Merge this character into another, which keeps both names (issue #355)."""
    into_id: int


class CharacterListResponse(BaseModel):
    """Character list response."""
    characters: List[CharacterResponse]
    total: int
