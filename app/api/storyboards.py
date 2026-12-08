"""
Storyboard API endpoints.
"""
import logging
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models import (
    get_db, User, Account, AccountType, Storyboard,
    StoryboardCollaborator, CollaborationRole, Card, CardType, PublishedVideo
)
from app.services.youtube import watch_url
from app.api.storyboard_schemas import (
    StoryboardCreate, StoryboardUpdate, StoryboardResponse,
    StoryboardListResponse, CollaboratorCreate, CollaboratorResponse,
    PlanLimits, TileVideo, VIDEO_ATTRIBUTES
)
from app.api.dependencies import get_current_user
from app.api.folders import get_user_folder
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storyboards", tags=["storyboards"])


async def check_storyboard_limit(user: User, db: Session) -> None:
    """
    Check if user has reached their storyboard limit.
    
    Args:
        user: Current user
        db: Database session
        
    Raises:
        HTTPException: If user has reached their limit
    """
    account = db.query(Account).filter(Account.user_id == user.id).first()
    if not account:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No account found"
        )
    
    # Count user's storyboards
    storyboard_count = db.query(func.count(Storyboard.id)).filter(
        Storyboard.user_id == user.id
    ).scalar()
    
    # Check limits based on account type
    if account.account_type == AccountType.FREE:
        if storyboard_count >= settings.FREE_STORYBOARD_LIMIT:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Free account limited to {plural_projects(settings.FREE_STORYBOARD_LIMIT)}. Upgrade to create more."
            )
    elif account.account_type == AccountType.PREMIUM:
        if settings.PREMIUM_STORYBOARD_LIMIT > 0 and storyboard_count >= settings.PREMIUM_STORYBOARD_LIMIT:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Premium account limited to {plural_projects(settings.PREMIUM_STORYBOARD_LIMIT)}. Upgrade to Pro for unlimited."
            )
    # Pro account has unlimited storyboards


def plural_projects(count: int) -> str:
    """'1 project' or '10 projects', for messages about plan limits."""
    return f"{count} {'project' if count == 1 else 'projects'}"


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

    collaborator = db.query(StoryboardCollaborator).filter(
        StoryboardCollaborator.storyboard_id == storyboard.id,
        StoryboardCollaborator.user_id == user.id
    ).first()
    return collaborator.role if collaborator else None


def with_role(storyboard: Storyboard, role: Optional[CollaborationRole]) -> StoryboardResponse:
    """A storyboard response that also says what the current user may do with it."""
    response = StoryboardResponse.model_validate(storyboard)
    response.role = role.value if role else None
    if role != CollaborationRole.OWNER:
        response.folder_id = None  # folders belong to the owner
    return response


def list_roles(storyboards: List[Storyboard], user: User, db: Session) -> dict:
    """The user's role on each storyboard, keyed by id, in one query."""
    roles = {sb.id: CollaborationRole.OWNER for sb in storyboards if sb.user_id == user.id}
    shared_ids = [sb.id for sb in storyboards if sb.id not in roles]
    if shared_ids:
        rows = db.query(StoryboardCollaborator.storyboard_id, StoryboardCollaborator.role).filter(
            StoryboardCollaborator.user_id == user.id,
            StoryboardCollaborator.storyboard_id.in_(shared_ids)
        ).all()
        roles.update(dict(rows))
    return roles


# A shot with no duration set counts as this long, as it does on the timeline
DEFAULT_SHOT_SECONDS = 3


def add_tile_summaries(responses: List[StoryboardResponse], db: Session) -> None:
    """Fill in what a project tile shows (scenes, shots, running time, last edit) in one query."""
    by_id = {response.id: response for response in responses}
    if not by_id:
        return
    cards = db.query(
        Card.id, Card.storyboard_id, Card.card_type, Card.parent_card_id, Card.duration, Card.updated_at
    ).filter(Card.storyboard_id.in_(by_id)).order_by(Card.storyboard_id, Card.position).all()

    scene_shots = {storyboard_id: {} for storyboard_id in by_id}
    for card in cards:
        if card.card_type == CardType.SCENE:
            scene_shots[card.storyboard_id][card.id] = 0
    for response in responses:
        response.duration_seconds = 0
        response.edited_at = response.updated_at
    for card in cards:
        response = by_id[card.storyboard_id]
        if card.updated_at and (response.edited_at is None or card.updated_at > response.edited_at):
            response.edited_at = card.updated_at
        if card.card_type != CardType.SHOT:
            continue
        response.duration_seconds += card.duration or DEFAULT_SHOT_SECONDS
        scenes = scene_shots[card.storyboard_id]
        if card.parent_card_id in scenes:
            scenes[card.parent_card_id] += 1
        else:
            # A shot not yet filed under a scene: count it as a scene of its own
            scenes[("loose", card.id)] = 1
    for response in responses:
        response.scene_shots = list(scene_shots[response.id].values())
    add_main_videos(by_id, db)


def add_main_videos(by_id: dict, db: Session) -> None:
    """Each project's main published video, in one query."""
    videos = db.query(PublishedVideo).filter(
        PublishedVideo.storyboard_id.in_(by_id), PublishedVideo.is_main.is_(True)
    ).all()
    for video in videos:
        by_id[video.storyboard_id].main_video = TileVideo(
            video_id=video.video_id, title=video.title, thumbnail_url=video.thumbnail_url,
            url=watch_url(video.video_id, video.kind),
        )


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


@router.post("", response_model=StoryboardResponse, status_code=status.HTTP_201_CREATED)
async def create_storyboard(
    storyboard_data: StoryboardCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Create a new storyboard.
    
    Args:
        storyboard_data: Storyboard creation data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Created storyboard
    """
    # Check storyboard limit
    await check_storyboard_limit(current_user, db)
    
    # Create storyboard
    storyboard = Storyboard(
        user_id=current_user.id,
        title=storyboard_data.title,
        description=storyboard_data.description,
        notes=storyboard_data.notes,
        is_public=storyboard_data.is_public,
        **storyboard_data.model_dump(include=set(VIDEO_ATTRIBUTES))
    )
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    
    logger.info(f"Storyboard created: {storyboard.id} by user {current_user.id}")
    return storyboard


@router.get("", response_model=StoryboardListResponse)
async def list_storyboards(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    include_archived: bool = Query(False),
    video_format: Optional[str] = Query(None),
    series: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List user's storyboards and those they collaborate on.

    Args:
        page: Page number
        page_size: Items per page
        include_archived: Also list archived storyboards
        video_format: Only this format (tutorial, review, ...)
        series: Only this series
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of storyboards
    """
    # Get storyboards owned by user
    owned_query = db.query(Storyboard).filter(Storyboard.user_id == current_user.id)

    # Get storyboards user collaborates on
    collab_ids = db.query(StoryboardCollaborator.storyboard_id).filter(
        StoryboardCollaborator.user_id == current_user.id
    ).subquery()

    collab_query = db.query(Storyboard).filter(Storyboard.id.in_(collab_ids))

    if not include_archived:
        owned_query = owned_query.filter(Storyboard.archived_at.is_(None))
        collab_query = collab_query.filter(Storyboard.archived_at.is_(None))
    if video_format:
        owned_query = owned_query.filter(Storyboard.video_format == video_format)
        collab_query = collab_query.filter(Storyboard.video_format == video_format)
    if series:
        owned_query = owned_query.filter(Storyboard.series == series)
        collab_query = collab_query.filter(Storyboard.series == series)

    # Combine queries
    all_storyboards = owned_query.union(collab_query)

    # Get total count
    total = all_storyboards.count()

    # Paginate and sort by last_accessed_at (most recent first)
    offset = (page - 1) * page_size
    storyboards = all_storyboards.order_by(
        Storyboard.last_accessed_at.desc().nullslast()
    ).offset(offset).limit(page_size).all()

    # Get plan limits
    account = db.query(Account).filter(Account.user_id == current_user.id).first()
    owned_count = db.query(func.count(Storyboard.id)).filter(
        Storyboard.user_id == current_user.id
    ).scalar()

    # Determine limits based on account type
    if account and account.account_type == AccountType.FREE:
        limit = settings.FREE_STORYBOARD_LIMIT
        can_create = owned_count < limit
        upgrade_message = "Upgrade to Premium to add more." if not can_create else None
    elif account and account.account_type == AccountType.PREMIUM:
        limit = settings.PREMIUM_STORYBOARD_LIMIT if settings.PREMIUM_STORYBOARD_LIMIT > 0 else -1
        can_create = limit == -1 or owned_count < limit
        upgrade_message = "Upgrade to Pro for as many as you need." if not can_create else None
    else:  # PRO or no account
        limit = -1  # Unlimited
        can_create = True
        upgrade_message = None

    plan_info = PlanLimits(
        account_type=account.account_type.value if account else "free",
        storyboard_limit=limit,
        storyboard_count=owned_count,
        can_create=can_create,
        upgrade_message=upgrade_message
    )

    roles = list_roles(storyboards, current_user, db)
    responses = [with_role(sb, roles.get(sb.id)) for sb in storyboards]
    add_tile_summaries(responses, db)
    return {
        "storyboards": responses,
        "total": total,
        "page": page,
        "page_size": page_size,
        "plan": plan_info
    }


@router.get("/{storyboard_id}", response_model=StoryboardResponse)
async def get_storyboard(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get a specific storyboard.

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        Storyboard
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    # Update last_accessed_at timestamp
    storyboard.last_accessed_at = func.now()
    db.commit()
    db.refresh(storyboard)

    return with_role(storyboard, get_storyboard_role(storyboard, current_user, db))


@router.put("/{storyboard_id}", response_model=StoryboardResponse)
async def update_storyboard(
    storyboard_id: int,
    storyboard_update: StoryboardUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update a storyboard (owner only).
    
    Args:
        storyboard_id: Storyboard ID
        storyboard_update: Update data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Updated storyboard
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    
    if storyboard_update.title is not None:
        storyboard.title = storyboard_update.title
    if storyboard_update.description is not None:
        storyboard.description = storyboard_update.description
    if storyboard_update.notes is not None:
        storyboard.notes = storyboard_update.notes
    if storyboard_update.is_public is not None:
        storyboard.is_public = storyboard_update.is_public
    if "folder_id" in storyboard_update.model_fields_set:
        if storyboard_update.folder_id is not None:
            get_user_folder(storyboard_update.folder_id, current_user, db)
        storyboard.folder_id = storyboard_update.folder_id
    for field in VIDEO_ATTRIBUTES:
        if field in storyboard_update.model_fields_set:
            setattr(storyboard, field, getattr(storyboard_update, field))
    
    db.commit()
    db.refresh(storyboard)
    
    logger.info(f"Storyboard updated: {storyboard.id} by user {current_user.id}")
    return with_role(storyboard, CollaborationRole.OWNER)


@router.post("/{storyboard_id}/archive", response_model=StoryboardResponse)
async def archive_storyboard(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Archive a storyboard (owner only): it leaves the default project list but
    still opens by id, and still counts towards the plan's storyboard limit.
    """
    return await set_archived(storyboard_id, True, current_user, db)


@router.post("/{storyboard_id}/unarchive", response_model=StoryboardResponse)
async def unarchive_storyboard(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Bring an archived storyboard back to the project list (owner only)."""
    return await set_archived(storyboard_id, False, current_user, db)


async def set_archived(storyboard_id: int, archived: bool, user: User, db: Session) -> StoryboardResponse:
    storyboard = await get_user_storyboard(storyboard_id, user, db, require_owner=True)
    if archived and storyboard.archived_at is None:
        storyboard.archived_at = datetime.now(timezone.utc)
    elif not archived:
        storyboard.archived_at = None
    db.commit()
    db.refresh(storyboard)
    logger.info(f"Storyboard {'archived' if archived else 'unarchived'}: {storyboard.id} by user {user.id}")
    return with_role(storyboard, CollaborationRole.OWNER)


@router.delete("/{storyboard_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_storyboard(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete a storyboard (owner only).
    
    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    
    db.delete(storyboard)
    db.commit()
    
    logger.info(f"Storyboard deleted: {storyboard_id} by user {current_user.id}")


@router.post("/{storyboard_id}/collaborators", response_model=CollaboratorResponse, status_code=status.HTTP_201_CREATED)
async def add_collaborator(
    storyboard_id: int,
    collaborator_data: CollaboratorCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Add a collaborator to a storyboard (owner only).
    
    Args:
        storyboard_id: Storyboard ID
        collaborator_data: Collaborator data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Created collaborator
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_owner=True)
    
    # Find user by username
    user_to_add = db.query(User).filter(User.username == collaborator_data.username).first()
    if not user_to_add:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )
    
    # Check if already a collaborator
    existing = db.query(StoryboardCollaborator).filter(
        StoryboardCollaborator.storyboard_id == storyboard_id,
        StoryboardCollaborator.user_id == user_to_add.id
    ).first()
    
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User is already a collaborator"
        )
    
    # Create collaborator
    collaborator = StoryboardCollaborator(
        storyboard_id=storyboard_id,
        user_id=user_to_add.id,
        role=CollaborationRole(collaborator_data.role),
        invited_by=current_user.id
    )
    db.add(collaborator)
    db.commit()
    db.refresh(collaborator)
    
    logger.info(f"Collaborator added to storyboard {storyboard_id}: user {user_to_add.id}")
    return collaborator


@router.get("/{storyboard_id}/collaborators", response_model=List[CollaboratorResponse])
async def list_collaborators(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List collaborators for a storyboard.
    
    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        List of collaborators
    """
    await get_user_storyboard(storyboard_id, current_user, db)
    
    collaborators = db.query(StoryboardCollaborator).filter(
        StoryboardCollaborator.storyboard_id == storyboard_id
    ).all()
    
    return collaborators
