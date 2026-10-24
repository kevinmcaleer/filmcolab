"""
Project folder schemas for API validation.
"""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field


class FolderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    parent_folder_id: Optional[int] = None


class FolderUpdate(BaseModel):
    """Only the fields sent are changed; parent_folder_id null moves it to the root."""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    parent_folder_id: Optional[int] = None
    position: Optional[int] = None


class FolderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    parent_folder_id: Optional[int]
    position: int
    created_at: datetime


class FolderListResponse(BaseModel):
    folders: List[FolderResponse]
