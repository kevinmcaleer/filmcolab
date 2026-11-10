"""
Collaborator schemas for the share dialog's API.
"""
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, model_validator

# Ownership is never granted: it is always the storyboard's user_id
GrantableRole = Literal["editor", "viewer"]


class CollaboratorCreate(BaseModel):
    """Add an existing user, named by exactly one of username or email."""
    username: Optional[str] = None
    email: Optional[str] = None
    role: GrantableRole = "viewer"

    @model_validator(mode="after")
    def one_identifier(self):
        if bool(self.username) == bool(self.email):
            raise ValueError("Give either a username or an email address")
        return self


class CollaboratorUpdate(BaseModel):
    """Change a collaborator's role."""
    role: GrantableRole


class CollaboratorResponse(BaseModel):
    """
    Someone with access to a storyboard. The owner is listed too, with role
    "owner" and no invited_at. Email addresses are never included.
    """
    storyboard_id: int
    user_id: int
    username: str
    full_name: Optional[str] = None
    role: str
    invited_at: Optional[datetime] = None
    accepted_at: Optional[datetime] = None
