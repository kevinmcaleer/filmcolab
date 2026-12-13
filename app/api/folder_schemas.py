"""
Project folder schemas for API validation.
"""
from datetime import datetime
from typing import Literal, Optional, List
from pydantic import BaseModel, ConfigDict, Field


# A top-level folder is a series unless it is made a plain folder (issue #480)
FolderKind = Literal["series", "folder"]


class FolderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    parent_folder_id: Optional[int] = None
    kind: FolderKind = "series"
    # One of the eight scene colours; left out, a series takes the next one
    colour: Optional[int] = Field(None, ge=1, le=8)


class FolderUpdate(BaseModel):
    """Only the fields sent are changed; parent_folder_id null moves it to the root."""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    parent_folder_id: Optional[int] = None
    position: Optional[int] = None
    kind: Optional[FolderKind] = None
    colour: Optional[int] = Field(None, ge=1, le=8)


class FolderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    parent_folder_id: Optional[int]
    position: int
    kind: str
    colour: Optional[int]
    created_at: datetime


class FolderListResponse(BaseModel):
    folders: List[FolderResponse]


class FolderOrder(BaseModel):
    """The folders of one parent in the order they should show; null is the top level.
    A folder listed that was elsewhere moves here."""
    parent_folder_id: Optional[int] = None
    folder_ids: List[int] = Field(..., min_length=1, max_length=500)
