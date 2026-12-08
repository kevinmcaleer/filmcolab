"""
Storyboard schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


class StoryboardBase(BaseModel):
    """Base storyboard schema."""
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None
    is_public: bool = False


class StoryboardCreate(StoryboardBase):
    """Storyboard creation schema."""
    pass


class StoryboardUpdate(BaseModel):
    """Storyboard update schema."""
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    notes: Optional[str] = None
    is_public: Optional[bool] = None
    # The owner's folder; send null to move it back to the root
    folder_id: Optional[int] = None


class StoryboardResponse(StoryboardBase):
    """Storyboard response schema."""
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime
    # The current user's role on it (owner, editor or viewer), so the client
    # knows whether to offer owner-only actions such as rename and delete
    role: Optional[str] = None
    archived_at: Optional[datetime] = None
    # The owner's folder, or None at the root (always None for shared storyboards)
    folder_id: Optional[int] = None
    # What the project chooser shows on a tile (only the list fills these in):
    # shots in each scene, in scene order; the running time in seconds; and
    # when the project or any of its shots was last changed
    scene_shots: Optional[List[int]] = None
    duration_seconds: Optional[int] = None
    edited_at: Optional[datetime] = None

    class Config:
        from_attributes = True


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


# Collaborator schemas
class CollaboratorBase(BaseModel):
    """Base collaborator schema."""
    user_id: int
    role: str = Field(..., pattern="^(owner|editor|viewer)$")


class CollaboratorCreate(BaseModel):
    """Collaborator creation schema."""
    username: str
    role: str = Field(default="viewer", pattern="^(owner|editor|viewer)$")


class CollaboratorResponse(BaseModel):
    """Collaborator response schema."""
    id: int
    storyboard_id: int
    user_id: int
    role: str
    invited_at: datetime
    accepted_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True
