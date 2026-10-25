"""
Comment API endpoints.

Comments are threads pinned to a passage of the script (see ``Comment``).
Anyone who can open the storyboard can start a thread, reply, resolve or
reopen one, and move pins as the script changes; only a comment's author can
edit or delete it.
"""
import logging
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.models import get_db, User, Storyboard, Comment
from app.api.comment_schemas import (
    CommentCreate, CommentUpdate, CommentResponse, CommentListResponse, AnchorsUpdate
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
    """Convert a Comment model to a response dict with username and replies."""
    return {
        "id": comment.id,
        "storyboard_id": comment.storyboard_id,
        "user_id": comment.user_id,
        "username": comment.user.username if comment.user else "Unknown",
        "content": comment.content,
        "parent_id": comment.parent_id,
        "anchor_from": comment.anchor_from or 0,
        "anchor_to": comment.anchor_to or 0,
        "quote": comment.quote or "",
        "resolved": comment.resolved_at is not None,
        "resolved_at": comment.resolved_at,
        "resolved_by": comment.resolved_by,
        "created_at": comment.created_at,
        "updated_at": comment.updated_at,
        "replies": [comment_to_response(r) for r in comment.replies],
    }


def find_comment(db: Session, storyboard_id: int, comment_id: int) -> Comment:
    """The storyboard's comment, or a 404."""
    comment = db.query(Comment).filter(
        Comment.id == comment_id,
        Comment.storyboard_id == storyboard_id
    ).first()
    if not comment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment not found"
        )
    return comment


def find_thread(db: Session, storyboard_id: int, comment_id: int) -> Comment:
    """The storyboard's thread (a comment that isn't a reply), or a 404."""
    comment = find_comment(db, storyboard_id, comment_id)
    if comment.parent_id is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment thread not found"
        )
    return comment


def require_author(comment: Comment, user: User, action: str) -> None:
    """Only a comment's author may change it."""
    if comment.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"You can only {action} your own comments"
        )


@router.post("", response_model=CommentResponse, status_code=status.HTTP_201_CREATED)
async def create_comment(
    storyboard_id: int,
    comment_data: CommentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Start a thread on a storyboard, pinned to a script passage, or reply to one.

    Args:
        storyboard_id: Storyboard ID
        comment_data: Comment creation data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Created comment
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    if comment_data.parent_id is not None:
        find_thread(db, storyboard_id, comment_data.parent_id)
        comment = Comment(
            storyboard_id=storyboard_id,
            user_id=current_user.id,
            parent_id=comment_data.parent_id,
            content=comment_data.content
        )
    else:
        comment = Comment(
            storyboard_id=storyboard_id,
            user_id=current_user.id,
            content=comment_data.content,
            anchor_from=comment_data.anchor_from,
            anchor_to=comment_data.anchor_to,
            quote=comment_data.quote
        )
    db.add(comment)
    db.commit()
    db.refresh(comment)

    logger.info(f"Comment created: {comment.id} in storyboard {storyboard_id}")
    return comment_to_response(comment)


@router.get("", response_model=CommentListResponse)
async def list_comments(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List a storyboard's threads with their replies, oldest first.

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of threads
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    threads = db.query(Comment).options(
        joinedload(Comment.user)
    ).filter(
        Comment.storyboard_id == storyboard_id,
        Comment.parent_id.is_(None)
    ).order_by(Comment.created_at.asc(), Comment.id.asc()).all()

    return {
        "comments": [comment_to_response(c) for c in threads],
        "total": len(threads)
    }


@router.put("/anchors", response_model=CommentListResponse)
async def move_anchors(
    storyboard_id: int,
    update: AnchorsUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Save where threads' passages are now, after the script was edited, so the
    pins stay on the right text the next time the storyboard is opened. An
    empty range for a thread with a quote means its passage was deleted.

    Args:
        storyboard_id: Storyboard ID
        update: The threads' new ranges
        current_user: Current authenticated user
        db: Database session

    Returns:
        The storyboard's threads
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    for anchor in update.anchors:
        find_thread(db, storyboard_id, anchor.id)
        update_keeping_edit_time(db, anchor.id, anchor_from=anchor.anchor_from, anchor_to=anchor.anchor_to)
    db.commit()

    return await list_comments(storyboard_id, current_user, db)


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
    await get_storyboard_with_access(storyboard_id, current_user, db)
    return comment_to_response(find_comment(db, storyboard_id, comment_id))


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

    comment = find_comment(db, storyboard_id, comment_id)
    require_author(comment, current_user, "edit")

    if comment_update.content is not None:
        comment.content = comment_update.content

    db.commit()
    db.refresh(comment)

    logger.info(f"Comment updated: {comment_id}")
    return comment_to_response(comment)


def update_keeping_edit_time(db: Session, comment_id: int, **values) -> None:
    """Change a comment without it showing as edited: ``updated_at`` is when its text changed."""
    db.query(Comment).filter(Comment.id == comment_id).update(
        {**values, Comment.updated_at: Comment.updated_at}, synchronize_session=False
    )


def set_resolved(db: Session, thread: Comment, user: Optional[User]) -> None:
    """Resolve the thread as ``user``, or reopen it with None."""
    update_keeping_edit_time(
        db, thread.id,
        resolved_at=datetime.now(timezone.utc) if user else None,
        resolved_by=user.username if user else None,
    )


@router.post("/{comment_id}/resolve", response_model=CommentResponse)
async def resolve_comment(
    storyboard_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Mark a thread as resolved; it is hidden from the script until reopened."""
    await get_storyboard_with_access(storyboard_id, current_user, db)

    thread = find_thread(db, storyboard_id, comment_id)
    set_resolved(db, thread, current_user)
    db.commit()
    db.refresh(thread)

    logger.info(f"Comment thread resolved: {comment_id}")
    return comment_to_response(thread)


@router.post("/{comment_id}/reopen", response_model=CommentResponse)
async def reopen_comment(
    storyboard_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Reopen a resolved thread."""
    await get_storyboard_with_access(storyboard_id, current_user, db)

    thread = find_thread(db, storyboard_id, comment_id)
    set_resolved(db, thread, None)
    db.commit()
    db.refresh(thread)

    logger.info(f"Comment thread reopened: {comment_id}")
    return comment_to_response(thread)


@router.delete("/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(
    storyboard_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete a comment, and its replies when it starts a thread. Only the
    comment author can delete their own comments.

    Args:
        storyboard_id: Storyboard ID
        comment_id: Comment ID
        current_user: Current authenticated user
        db: Database session
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    comment = find_comment(db, storyboard_id, comment_id)
    require_author(comment, current_user, "delete")

    db.delete(comment)
    db.commit()

    logger.info(f"Comment deleted: {comment_id}")
