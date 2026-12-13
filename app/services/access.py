"""
Who may see or change a storyboard, in one place (#61).

get_storyboard_role is synchronous and raises nothing, so WebSocket handlers
can use it; get_user_storyboard and get_card_with_access raise the HTTP
errors the REST endpoints return.
"""
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models import Card, CollaborationRole, Storyboard, StoryboardCollaborator, User


def get_storyboard_role(
    storyboard: Storyboard,
    user: User,
    db: Session
) -> Optional[CollaborationRole]:
    """
    Return the user's role on a storyboard: OWNER, EDITOR, VIEWER, or None for no access.

    Synchronous and exception-free so both REST dependencies and WebSocket
    handlers can share the same access rule.
    """
    if storyboard.user_id == user.id:
        return CollaborationRole.OWNER

    collaborator = existing_collaborator(db, storyboard.id, user.id)
    return collaborator_role(collaborator.role) if collaborator else None


def collaborator_role(role: CollaborationRole) -> CollaborationRole:
    """A collaborator row's effective role: ownership comes only from storyboards.user_id."""
    return CollaborationRole.EDITOR if role == CollaborationRole.OWNER else role


def existing_collaborator(db: Session, storyboard_id: int, user_id: int) -> Optional[StoryboardCollaborator]:
    """The user's collaborator row on a storyboard, if any."""
    return db.query(StoryboardCollaborator).filter(
        StoryboardCollaborator.storyboard_id == storyboard_id,
        StoryboardCollaborator.user_id == user_id
    ).first()


async def get_user_storyboard(
    storyboard_id: int,
    user: User,
    db: Session,
    require_owner: bool = False,
    require_editor: bool = False
) -> Storyboard:
    """
    Get a storyboard that the user owns or has access to.
    
    Args:
        storyboard_id: Storyboard ID
        user: Current user
        db: Database session
        require_owner: If True, user must be the owner
        require_editor: If True, collaborators with the VIEWER role are rejected
        
    Returns:
        Storyboard
        
    Raises:
        HTTPException: If storyboard not found or access denied
    """
    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    
    if not storyboard:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found"
        )
    
    role = get_storyboard_role(storyboard, user, db)
    if role == CollaborationRole.OWNER:
        return storyboard
    
    if require_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owner can perform this action"
        )
    
    if role is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied"
        )

    if require_editor and role == CollaborationRole.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewers cannot modify this storyboard"
        )
    
    return storyboard


async def get_card_with_access(
    storyboard_id: int, card_id: int, user: User, db: Session, require_editor: bool = False
) -> Card:
    """
    A card the user may see (or change, with require_editor). The card must
    belong to the storyboard in the path, so access to one storyboard never
    reaches another storyboard's cards.
    """
    await get_user_storyboard(storyboard_id, user, db, require_editor=require_editor)
    card = db.query(Card).filter(Card.id == card_id, Card.storyboard_id == storyboard_id).first()
    if not card:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Card not found")
    return card
