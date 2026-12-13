"""
Storyboard API endpoints.
"""
import logging
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from sqlalchemy import func, or_

from app.models import (
    get_db, User, Account, AccountType, Storyboard,
    StoryboardCollaborator, CollaborationRole, Card, CardType, PublishedVideo, ProjectStageChange, ProjectStep,
    CreativeDirection, ScheduleTemplate
)
from app.services.youtube import watch_url
from app.services.ideas import mark_done_for as mark_idea_done
from app.services.build_stage import without_build
from app.services.workflow_steps import FINISHED_STATUSES, ensure_project_steps, visible_steps
from app.api.storyboard_schemas import (
    StoryboardCreate, StoryboardUpdate, StoryboardResponse,
    StoryboardListResponse,
    PlanLimits, TileVideo, CoverShot, PinChange, ProjectOrder, VIDEO_ATTRIBUTES, StageChange, StageHistoryResponse
)
from app.api.dependencies import get_current_user
from app.api.folders import get_user_folder
from app.services.project_series import file_project, next_position, order_projects, series_name
from config.settings import settings

from app.services.script_store import with_script_title
from app.services.script_notes import script_notes
from app.services.shot_status import nothing_to_film
from app.services.project_user_states import add_user_states, last_opened, mark_opened, set_pinned
from app.services.project_covers import cover_candidates, cover_shots_for, shots_in_script_order
from app.services.script_templates import find_template, script_for_project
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
        roles.update({sb_id: collaborator_role(role) for sb_id, role in rows})
    return roles


# A shot with no duration set counts as this long, as it does on the timeline
DEFAULT_SHOT_SECONDS = 3


def add_tile_summaries(responses: List[StoryboardResponse], db: Session) -> None:
    """Fill in what a project tile shows (scenes, shots, running time, last edit) in one query."""
    by_id = {response.id: response for response in responses}
    if not by_id:
        return
    cards = db.query(
        Card.id, Card.storyboard_id, Card.card_type, Card.parent_card_id, Card.duration, Card.updated_at,
        Card.shot_status
    ).filter(Card.storyboard_id.in_(by_id)).order_by(Card.storyboard_id, Card.position).all()

    scene_shots = {storyboard_id: {} for storyboard_id in by_id}
    for card in cards:
        if card.card_type == CardType.SCENE:
            scene_shots[card.storyboard_id][card.id] = 0
    for response in responses:
        response.duration_seconds = 0
        response.shots_filmed = 0
        response.shots_edited = 0
        response.edited_at = response.updated_at
    for card in cards:
        response = by_id[card.storyboard_id]
        if card.updated_at and (response.edited_at is None or card.updated_at > response.edited_at):
            response.edited_at = card.updated_at
        if card.card_type != CardType.SHOT:
            continue
        response.duration_seconds += card.duration or DEFAULT_SHOT_SECONDS
        if nothing_to_film(card.shot_status):
            response.shots_filmed += 1
        if card.shot_status == "edited":
            response.shots_edited += 1
        scenes = scene_shots[card.storyboard_id]
        if card.parent_card_id in scenes:
            scenes[card.parent_card_id] += 1
        else:
            # A shot not yet filed under a scene: count it as a scene of its own
            scenes[("loose", card.id)] = 1
    for response in responses:
        response.scene_shots = list(scene_shots[response.id].values())
    add_cover_shots(by_id, cards, db)
    add_main_videos(by_id, db)
    add_step_progress(by_id, db)
    add_working_titles(by_id, db)
    add_stage_dues(by_id, db)


def add_cover_shots(by_id: dict, cards: list, db: Session) -> None:
    """The shots each tile can draw its cover from (issue #479), in one query."""
    in_order = shots_in_script_order(cards)
    wanted = {storyboard_id: cover_candidates(in_order.get(storyboard_id, []), response.cover_card_id)
              for storyboard_id, response in by_id.items()}
    for storyboard_id, shots in cover_shots_for(wanted, db).items():
        by_id[storyboard_id].cover_shots = [CoverShot(**shot) for shot in shots]


def add_step_progress(by_id: dict, db: Session) -> None:
    """Steps finished and steps shown on each project's workflow map (issue #198), in one query."""
    steps = {}
    for row in db.query(ProjectStep.storyboard_id, ProjectStep.kind, ProjectStep.status, ProjectStep.stage).filter(
            ProjectStep.storyboard_id.in_(by_id)):
        steps.setdefault(row.storyboard_id, []).append(row)
    for storyboard_id, rows in steps.items():
        shown = visible_steps(without_build(rows, by_id[storyboard_id].has_build_stage))
        by_id[storyboard_id].steps_total = len(shown)
        by_id[storyboard_id].steps_done = sum(row.status in FINISHED_STATUSES for row in shown)


def add_working_titles(by_id: dict, db: Session) -> None:
    """Each project's locked working title from its creative direction (issue #455), in one query."""
    rows = db.query(CreativeDirection.storyboard_id, CreativeDirection.working_title, CreativeDirection.locked).filter(
        CreativeDirection.storyboard_id.in_(by_id), CreativeDirection.working_title.isnot(None))
    for storyboard_id, title, locked in rows:
        if "working_title" in (locked or []):
            by_id[storyboard_id].working_title = title


def add_stage_dues(by_id: dict, db: Session) -> None:
    """The due date of the stage each project is in, by its owner's schedule template (issue #459)."""
    from types import SimpleNamespace

    from app.services import schedule as sched
    rows = db.query(Storyboard.id, Storyboard.user_id, Storyboard.stage, Storyboard.target_publish_date,
                    Storyboard.stage_dues, Storyboard.build_stage, Storyboard.video_format).filter(
        Storyboard.id.in_(by_id)).all()
    rows = [row for row in rows if row.target_publish_date or row.stage_dues]
    if not rows:
        return
    templates = {t.user_id: sched.stages_of(t) for t in
                 db.query(ScheduleTemplate).filter(ScheduleTemplate.user_id.in_({row.user_id for row in rows}))}
    for row in rows:
        project = SimpleNamespace(stage=row.stage, target_publish_date=row.target_publish_date,
                                  stage_dues=row.stage_dues, build_stage=row.build_stage,
                                  video_format=row.video_format)
        dues = sched.effective_dues(project, templates.get(row.user_id, sched.DEFAULT_STAGES))
        by_id[row.id].stage_due = dues.get(row.stage)
        by_id[row.id].stage_late = sched.late_stage(project, dues) is not None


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

    # A template gives the script a starting shape and fills the video fields not sent (issue #321)
    template = None
    if storyboard_data.template:
        template = find_template(db, current_user, storyboard_data.template)
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That template no longer exists")
    attributes = storyboard_data.model_dump(include=set(VIDEO_ATTRIBUTES))
    if template:
        for field in ("video_format", "hook_style", "target_seconds"):
            if field not in storyboard_data.model_fields_set and template.get(field) is not None:
                attributes[field] = template[field]

    if storyboard_data.folder_id is not None:
        folder = get_user_folder(storyboard_data.folder_id, current_user, db)
        # A project started in a series belongs to it (issue #480)
        attributes["series"] = series_name(folder) or attributes.get("series")
        attributes["series_position"] = next_position(folder.id, db)  # a new episode goes last

    # Create storyboard
    storyboard = Storyboard(
        user_id=current_user.id,
        folder_id=storyboard_data.folder_id,
        title=storyboard_data.title,
        description=storyboard_data.description,
        notes=storyboard_data.notes,
        is_public=storyboard_data.is_public,
        stage=storyboard_data.stage or "script",
        **attributes
    )
    db.add(storyboard)
    db.flush()
    db.add(ProjectStageChange(storyboard_id=storyboard.id, from_stage=None, to_stage=storyboard.stage,
                              changed_by=current_user.id))
    # The project keeps the steps of the template it started with (issue #198)
    ensure_project_steps(storyboard, db)
    db.commit()
    if template:
        from app.services.script_sync import write_script
        await write_script(db, storyboard.id, script_for_project(template, storyboard.title), current_user)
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
    stage: Optional[str] = Query(None),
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
        stage: Only projects in this workflow stage
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of storyboards
    """
    # Storyboards the user owns or collaborates on, in one query. Not a UNION:
    # PostgreSQL can't compare json columns (tags), so UNION fails there.
    collab_ids = db.query(StoryboardCollaborator.storyboard_id).filter(
        StoryboardCollaborator.user_id == current_user.id
    )
    all_storyboards = db.query(Storyboard).filter(
        or_(Storyboard.user_id == current_user.id, Storyboard.id.in_(collab_ids))
    )

    if not include_archived:
        all_storyboards = all_storyboards.filter(Storyboard.archived_at.is_(None))
    if video_format:
        all_storyboards = all_storyboards.filter(Storyboard.video_format == video_format)
    if series:
        all_storyboards = all_storyboards.filter(Storyboard.series == series)
    if stage:
        all_storyboards = all_storyboards.filter(Storyboard.stage == stage)

    # Get total count
    total = all_storyboards.count()

    # Most recently opened by this person first (issue #478)
    offset = (page - 1) * page_size
    storyboards = last_opened(all_storyboards, current_user).offset(offset).limit(page_size).all()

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
    add_user_states(responses, current_user, db)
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
    peek: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get a specific storyboard.

    Args:
        storyboard_id: Storyboard ID
        peek: Read it without counting as opening it (the projects page
            fetches a project while the pointer is over its tile, issue #471)
        current_user: Current authenticated user
        db: Database session

    Returns:
        Storyboard
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)

    if not peek:
        # Opening it moves it to the top of this person's projects page (issue #478)
        mark_opened(storyboard, current_user, db)
        db.commit()
        db.refresh(storyboard)

    response = with_role(storyboard, get_storyboard_role(storyboard, current_user, db))
    response.shared = db.query(StoryboardCollaborator.id).filter(
        StoryboardCollaborator.storyboard_id == storyboard.id
    ).first() is not None
    response.script_notes = script_notes(storyboard.script_markdown)
    return response


def cover_shot_of(storyboard: Storyboard, card_id: Optional[int], db: Session) -> Optional[int]:
    """The id of one of the project's own shots to use as its cover; None is automatic."""
    if card_id is None:
        return None
    shot = db.query(Card.id).filter(
        Card.id == card_id, Card.storyboard_id == storyboard.id, Card.card_type == CardType.SHOT
    ).first()
    if not shot:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That shot is not in this project")
    return card_id


@router.put("/order", status_code=status.HTTP_204_NO_CONTENT)
async def order_storyboards(
    order: ProjectOrder,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Put one folder's projects in episode order (issue #482). A project of
    yours listed that was elsewhere is filed in the folder, so a drop on a
    shelf is one request."""
    folder = get_user_folder(order.folder_id, current_user, db) if order.folder_id is not None else None
    owned = {sb.id: sb for sb in db.query(Storyboard).filter(
        Storyboard.user_id == current_user.id, Storyboard.id.in_(order.storyboard_ids))}
    if len(owned) != len(set(order.storyboard_ids)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Storyboard not found")
    order_projects([owned[sb_id] for sb_id in dict.fromkeys(order.storyboard_ids)], folder)
    db.commit()


@router.put("/{storyboard_id}", response_model=StoryboardResponse)
async def update_storyboard(
    storyboard_id: int,
    storyboard_update: StoryboardUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update a storyboard. Owner only, except that editors may save the notes
    and the breakdown's choices on their own (the Notes pane and the
    Breakdown list send nothing else).
    """
    notes_only = bool(storyboard_update.model_fields_set) and storyboard_update.model_fields_set <= {"notes", "breakdown_choices"}
    storyboard = await get_user_storyboard(
        storyboard_id, current_user, db, require_owner=not notes_only, require_editor=notes_only
    )
    
    if storyboard_update.title is not None:
        storyboard.title = storyboard_update.title
        # The script's `// Title:` line follows the project's name (#302)
        storyboard.script_markdown = with_script_title(storyboard.script_markdown, storyboard.title)
    if storyboard_update.description is not None:
        storyboard.description = storyboard_update.description
    if storyboard_update.notes is not None:
        storyboard.notes = storyboard_update.notes
    if storyboard_update.is_public is not None:
        storyboard.is_public = storyboard_update.is_public
    if storyboard_update.breakdown_choices is not None:
        # The Breakdown list and the tag categories each send their own part: keep the rest
        sent = storyboard_update.breakdown_choices
        kept = dict(storyboard.breakdown_choices or {})
        kept.update({key: value for key, value in sent.model_dump().items() if key in sent.model_fields_set})
        storyboard.breakdown_choices = kept
    if "folder_id" in storyboard_update.model_fields_set:
        folder = None
        if storyboard_update.folder_id is not None:
            folder = get_user_folder(storyboard_update.folder_id, current_user, db)
        if storyboard.user_id == current_user.id:  # folders belong to the owner
            file_project(storyboard, folder)
    if "cover_card_id" in storyboard_update.model_fields_set:
        storyboard.cover_card_id = cover_shot_of(storyboard, storyboard_update.cover_card_id, db)
    for field in VIDEO_ATTRIBUTES:
        if field in storyboard_update.model_fields_set:
            setattr(storyboard, field, getattr(storyboard_update, field))
    # In a series the Series field is the series' name, whatever was typed (issue #480)
    storyboard.series = series_name(storyboard.folder) or storyboard.series

    db.commit()
    db.refresh(storyboard)
    
    logger.info(f"Storyboard updated: {storyboard.id} by user {current_user.id}")
    return with_role(storyboard, get_storyboard_role(storyboard, current_user, db))


@router.put("/{storyboard_id}/stage", response_model=StoryboardResponse)
async def set_stage(
    storyboard_id: int,
    change: StageChange,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Move a project to another workflow stage (owners and editors). Each move
    is logged with who made it and when; moving to the current stage does nothing.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if storyboard.stage != change.stage:
        db.add(ProjectStageChange(storyboard_id=storyboard.id, from_stage=storyboard.stage,
                                  to_stage=change.stage, changed_by=current_user.id))
        storyboard.stage = change.stage
        if change.stage == "learn":
            mark_idea_done(db, storyboard)
        db.commit()
        db.refresh(storyboard)
        logger.info(f"Storyboard {storyboard.id} moved to {change.stage} by user {current_user.id}")
    return with_role(storyboard, get_storyboard_role(storyboard, current_user, db))


@router.get("/{storyboard_id}/stage-history", response_model=StageHistoryResponse)
async def stage_history(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Every stage the project has been in, oldest first, with who moved it and when."""
    await get_user_storyboard(storyboard_id, current_user, db)
    changes = db.query(ProjectStageChange).filter(
        ProjectStageChange.storyboard_id == storyboard_id
    ).order_by(ProjectStageChange.changed_at, ProjectStageChange.id).all()
    return {"changes": changes}


@router.put("/{storyboard_id}/pin", response_model=StoryboardResponse)
async def pin_storyboard(
    storyboard_id: int,
    change: PinChange,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Pin or unpin a project on your own projects page. Anyone who can open it can pin it."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    state = set_pinned(storyboard, current_user, change.pinned, db)
    db.commit()
    response = with_role(storyboard, get_storyboard_role(storyboard, current_user, db))
    response.pinned = state.pinned_at is not None
    response.opened_at = state.last_opened_at
    return response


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
        mark_idea_done(db, storyboard)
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
