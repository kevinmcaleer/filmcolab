"""
Collaborator API: who a storyboard is shared with, and with which role.

The owner adds existing users by username or email, changes their role and
removes them; any collaborator may leave. Ownership is never granted.
"""
import logging
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, StoryboardCollaborator, CollaborationRole
from app.api.collaborator_schemas import CollaboratorCreate, CollaboratorUpdate, CollaboratorResponse
from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard, existing_collaborator, collaborator_role
from app.services.websocket_manager import disconnect_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storyboards", tags=["collaborators"])


def find_user(db: Session, data: CollaboratorCreate) -> User:
    """The user named by username or email, or 404."""
    if data.username:
        user = db.query(User).filter(User.username == data.username.strip()).first()
    else:
        user = db.query(User).filter(func.lower(User.email) == data.email.strip().lower()).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user


def owner_entry(storyboard: Storyboard) -> CollaboratorResponse:
    """The storyboard's owner, shown first in the people list."""
    owner = storyboard.owner
    return CollaboratorResponse(
        storyboard_id=storyboard.id, user_id=owner.id, username=owner.username,
        full_name=owner.full_name, role=CollaborationRole.OWNER.value,
    )


def collaborator_entry(collaborator: StoryboardCollaborator) -> CollaboratorResponse:
    """One collaborator for the people list."""
    return CollaboratorResponse(
        storyboard_id=collaborator.storyboard_id, user_id=collaborator.user_id,
        username=collaborator.user.username, full_name=collaborator.user.full_name,
        role=collaborator_role(collaborator.role).value,
        invited_at=collaborator.invited_at, accepted_at=collaborator.accepted_at,
    )


def get_collaborator_or_404(db: Session, storyboard_id: int, user_id: int) -> StoryboardCollaborator:
    collaborator = existing_collaborator(db, storyboard_id, user_id)
    if not collaborator:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collaborator not found")
    return collaborator


def add_collaborator_row(
    db: Session, storyboard: Storyboard, user: User, role: CollaborationRole, invited_by: int
) -> StoryboardCollaborator:
    """
    Give a user access to a storyboard. 400 when they already have it. Shared
    with the invitation accept flow.
    """
    if user.id == storyboard.user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The owner already has access")
    if existing_collaborator(db, storyboard.id, user.id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User is already a collaborator")

    collaborator = StoryboardCollaborator(
        storyboard_id=storyboard.id, user_id=user.id, role=role,
        invited_by=invited_by, accepted_at=datetime.now(timezone.utc),
    )
    db.add(collaborator)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User is already a collaborator")
    db.refresh(collaborator)
    logger.info(f"Collaborator added to storyboard {storyboard.id}: user {user.id}")
    return collaborator


@router.post("/{storyboard_id}/collaborators", response_model=CollaboratorResponse,
             status_code=status.HTTP_201_CREATED)
async def add_collaborator(
    storyboard_id: int,
    data: CollaboratorCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Share a storyboard with an existing user (owner only)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    user = find_user(db, data)
    collaborator = add_collaborator_row(db, storyboard, user, CollaborationRole(data.role), current_user.id)
    return collaborator_entry(collaborator)


@router.get("/{storyboard_id}/collaborators", response_model=List[CollaboratorResponse])
async def list_collaborators(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Everyone with access to a storyboard, owner first (any role may read)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    collaborators = db.query(StoryboardCollaborator).filter(
        StoryboardCollaborator.storyboard_id == storyboard_id
    ).order_by(StoryboardCollaborator.invited_at, StoryboardCollaborator.id).all()
    return [owner_entry(storyboard)] + [collaborator_entry(c) for c in collaborators]


@router.patch("/{storyboard_id}/collaborators/{user_id}", response_model=CollaboratorResponse)
async def update_collaborator(
    storyboard_id: int,
    user_id: int,
    data: CollaboratorUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Change a collaborator's role (owner only)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    collaborator = get_collaborator_or_404(db, storyboard_id, user_id)
    collaborator.role = CollaborationRole(data.role)
    db.commit()
    db.refresh(collaborator)
    logger.info(f"Collaborator {user_id} on storyboard {storyboard_id} is now {data.role}")
    return collaborator_entry(collaborator)


@router.delete("/{storyboard_id}/collaborators/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_collaborator(
    storyboard_id: int,
    user_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Remove a collaborator. The owner may remove anyone; a collaborator may
    remove only themselves (leave). Their open sockets are closed.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    if current_user.id != storyboard.user_id and current_user.id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Only the owner can remove other collaborators")
    collaborator = get_collaborator_or_404(db, storyboard_id, user_id)
    db.delete(collaborator)
    db.commit()
    await disconnect_user(storyboard_id, user_id)
    logger.info(f"Collaborator {user_id} removed from storyboard {storyboard_id} by user {current_user.id}")
