"""
Pydantic schemas for API request/response validation.
"""
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, EmailStr, Field


# User Schemas
class UserBase(BaseModel):
    """Base user schema."""
    email: EmailStr
    username: str = Field(..., min_length=3, max_length=100)
    full_name: Optional[str] = None


class UserCreate(UserBase):
    """User creation schema."""
    password: str = Field(..., min_length=8, max_length=100)


class UserLogin(BaseModel):
    """User login schema."""
    username: str
    password: str


class UserResponse(UserBase):
    """User response schema."""
    id: int
    is_active: bool
    is_verified: bool
    created_at: datetime
    theme: Optional[str] = None
    words_per_minute: Optional[int] = None
    writing_style: Optional[str] = None

    class Config:
        from_attributes = True


class RegisterResponse(UserResponse):
    """A new user, already signed in (issue #320): the same token login gives."""
    access_token: str
    token_type: str = "bearer"


class UserUpdate(BaseModel):
    """User update schema."""
    email: Optional[EmailStr] = None
    full_name: Optional[str] = None
    password: Optional[str] = Field(None, min_length=8, max_length=100)
    theme: Optional[Literal["light", "dark", "system"]] = None
    # Reading speed for script timings (issue #326)
    words_per_minute: Optional[int] = Field(None, ge=60, le=300)
    # Default writing style for their projects (issue #325); "auto" tells it from each script
    writing_style: Optional[Literal["film", "youtube", "auto"]] = None


# Token Schemas
class Token(BaseModel):
    """Token response schema."""
    access_token: str
    token_type: str = "bearer"


class TokenData(BaseModel):
    """Token data schema."""
    user_id: Optional[int] = None


# Account Schemas
class AccountResponse(BaseModel):
    """Account response schema."""
    id: int
    user_id: int
    account_type: str
    subscription_status: Optional[str] = None
    subscription_start_date: Optional[datetime] = None
    subscription_end_date: Optional[datetime] = None
    created_at: datetime

    class Config:
        from_attributes = True


class UserWithAccountResponse(UserResponse):
    """User response with account information."""
    account: Optional[AccountResponse] = None
