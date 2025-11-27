"""
Comment API endpoints.
"""
import logging
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, Comment
from app.api.comment_schemas import (
    CommentCreate, CommentUpdate, CommentResponse, CommentListResponse
)
from app.api.dependencies import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storyboards/{storyboard_id}/comments", tags=["comments"])


async def get_storyboard_with_access(
    storyboard_id: int,
    user: User,
    db: Session
) -> Storyboard:
    """Get storyboard if user has access."""
    from app.api.storyboards import get_user_storyboard
    return await get_user_storyboard(storyboard_id, user, db)


def comment_to_response(comment: Comment) -> dict:
    """Convert a Comment model to response dict with username."""
    return {
        "id": comment.id,
        "storyboard_id": comment.storyboard_id,
        "user_id": comment.user_id,
        "username": comment.user.username if comment.user else "Unknown",
        "content": comment.content,
        "created_at": comment.created_at,
        "updated_at": comment.updated_at
    }


@router.post("", response_model=CommentResponse, status_code=status.HTTP_201_CREATED)
async def create_comment(
    storyboard_id: int,
    comment_data: CommentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Create a new comment on a storyboard.

    Args:
        storyboard_id: Storyboard ID
        comment_data: Comment creation data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Created comment
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    comment = Comment(
        storyboard_id=storyboard_id,
        user_id=current_user.id,
        content=comment_data.content
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)

    logger.info(f"Comment created: {comment.id} in storyboard {storyboard_id}")

    # Return response with current user's username (since we know who created it)
    return {
        "id": comment.id,
        "storyboard_id": comment.storyboard_id,
        "user_id": comment.user_id,
        "username": current_user.username,
        "content": comment.content,
        "created_at": comment.created_at,
        "updated_at": comment.updated_at
    }


@router.get("", response_model=CommentListResponse)
async def list_comments(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List all comments on a storyboard, ordered chronologically.

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of comments
    """
    from sqlalchemy.orm import joinedload

    await get_storyboard_with_access(storyboard_id, current_user, db)

    comments = db.query(Comment).options(
        joinedload(Comment.user)
    ).filter(
        Comment.storyboard_id == storyboard_id
    ).order_by(Comment.created_at.asc()).all()

    return {
        "comments": [comment_to_response(c) for c in comments],
        "total": len(comments)
    }


@router.get("/{comment_id}", response_model=CommentResponse)
async def get_comment(
    storyboard_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get a specific comment.

    Args:
        storyboard_id: Storyboard ID
        comment_id: Comment ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        Comment
    """
    from sqlalchemy.orm import joinedload

    await get_storyboard_with_access(storyboard_id, current_user, db)

    comment = db.query(Comment).options(
        joinedload(Comment.user)
    ).filter(
        Comment.id == comment_id,
        Comment.storyboard_id == storyboard_id
    ).first()

    if not comment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment not found"
        )

    return comment_to_response(comment)


@router.put("/{comment_id}", response_model=CommentResponse)
async def update_comment(
    storyboard_id: int,
    comment_id: int,
    comment_update: CommentUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update a comment. Only the comment author can update their own comments.

    Args:
        storyboard_id: Storyboard ID
        comment_id: Comment ID
        comment_update: Update data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Updated comment
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    comment = db.query(Comment).filter(
        Comment.id == comment_id,
        Comment.storyboard_id == storyboard_id
    ).first()

    if not comment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment not found"
        )

    # Only the author can update their comment
    if comment.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only edit your own comments"
        )

    if comment_update.content is not None:
        comment.content = comment_update.content

    db.commit()
    db.refresh(comment)

    logger.info(f"Comment updated: {comment_id}")

    # Return response with current user's username (since only author can update)
    return {
        "id": comment.id,
        "storyboard_id": comment.storyboard_id,
        "user_id": comment.user_id,
        "username": current_user.username,
        "content": comment.content,
        "created_at": comment.created_at,
        "updated_at": comment.updated_at
    }


@router.delete("/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(
    storyboard_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete a comment. Only the comment author can delete their own comments.

    Args:
        storyboard_id: Storyboard ID
        comment_id: Comment ID
        current_user: Current authenticated user
        db: Database session
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    comment = db.query(Comment).filter(
        Comment.id == comment_id,
        Comment.storyboard_id == storyboard_id
    ).first()

    if not comment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment not found"
        )

    # Only the author can delete their comment
    if comment.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own comments"
        )

    db.delete(comment)
    db.commit()

    logger.info(f"Comment deleted: {comment_id}")
