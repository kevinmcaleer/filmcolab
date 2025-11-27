"""
Metadata schemas for locations, props, and card assignments.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


# ============================================
# Location Schemas
# ============================================

class LocationBase(BaseModel):
    """Base location schema."""
    name: str = Field(..., min_length=1, max_length=255)
    address: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None


class LocationCreate(LocationBase):
    """Location creation schema."""
    pass


class LocationUpdate(BaseModel):
    """Location update schema."""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    address: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None


class LocationResponse(LocationBase):
    """Location response schema."""
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class LocationListResponse(BaseModel):
    """Location list response."""
    locations: List[LocationResponse]
    total: int


# ============================================
# Prop Schemas
# ============================================

class PropBase(BaseModel):
    """Base prop schema."""
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None


class PropCreate(PropBase):
    """Prop creation schema."""
    pass


class PropUpdate(BaseModel):
    """Prop update schema."""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None


class PropResponse(PropBase):
    """Prop response schema."""
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class PropListResponse(BaseModel):
    """Prop list response."""
    props: List[PropResponse]
    total: int


# ============================================
# Card Assignment Schemas
# ============================================

class CardLocationAssign(BaseModel):
    """Assign location to card."""
    location_id: int


class CardLocationResponse(BaseModel):
    """Card location response."""
    id: int
    card_id: int
    location_id: int
    location: LocationResponse

    class Config:
        from_attributes = True


class CardPropAssign(BaseModel):
    """Assign prop to card."""
    prop_id: int
    quantity: int = 1


class CardPropResponse(BaseModel):
    """Card prop response."""
    id: int
    card_id: int
    prop_id: int
    quantity: int
    prop: PropResponse

    class Config:
        from_attributes = True


class CardCastAssign(BaseModel):
    """Assign character to card."""
    character_id: int


class CardCastResponse(BaseModel):
    """Card cast response."""
    id: int
    card_id: int
    character_id: int

    class Config:
        from_attributes = True
