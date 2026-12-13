"""
Project folder API: each user's own tree of folders for the storyboards they
own. Deleting a folder deletes the folders inside it but never a storyboard:
its storyboards move back to the root.
"""
import logging
from typing import Optional, Set

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, ProjectFolder
from app.api.dependencies import get_current_user
from app.api.folder_schemas import FolderCreate, FolderOrder, FolderUpdate, FolderResponse, FolderListResponse
from app.services import project_series

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/folders", tags=["folders"])


def get_user_folder(folder_id: int, user: User, db: Session) -> ProjectFolder:
    """The user's own folder, or 404 (other users' folders are not revealed)."""
    folder = db.query(ProjectFolder).filter(
        ProjectFolder.id == folder_id, ProjectFolder.user_id == user.id
    ).first()
    if not folder:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found")
    return folder


def check_parent(parent_id: Optional[int], user: User, db: Session) -> None:
    """A parent must be one of the user's folders (None is the root)."""
    if parent_id is not None:
        get_user_folder(parent_id, user, db)


def descendant_ids(folder_id: int, user: User, db: Session) -> Set[int]:
    """The folder and every folder nested inside it."""
    folders = db.query(ProjectFolder.id, ProjectFolder.parent_folder_id).filter(
        ProjectFolder.user_id == user.id
    ).all()
    children = {}
    for fid, parent in folders:
        children.setdefault(parent, []).append(fid)
    found, pending = set(), [folder_id]
    while pending:
        current = pending.pop()
        found.add(current)
        pending.extend(children.get(current, []))
    return found


@router.get("", response_model=FolderListResponse)
async def list_folders(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The current user's folders, flat, in display order; the client builds the tree."""
    folders = db.query(ProjectFolder).filter(ProjectFolder.user_id == current_user.id).order_by(
        ProjectFolder.position, ProjectFolder.name
    ).all()
    return {"folders": folders}


@router.post("", response_model=FolderResponse, status_code=status.HTTP_201_CREATED)
async def create_folder(
    folder: FolderCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_parent(folder.parent_folder_id, current_user, db)
    top_level = folder.parent_folder_id is None
    colour = folder.colour
    if top_level and folder.kind == project_series.SERIES and colour is None:
        colour = project_series.next_colour(current_user.id, db)
    created = ProjectFolder(user_id=current_user.id, name=folder.name.strip(), parent_folder_id=folder.parent_folder_id,
                            kind=folder.kind, colour=colour if top_level else None)
    db.add(created)
    db.commit()
    db.refresh(created)
    logger.info(f"Folder created: {created.id} by user {current_user.id}")
    return created


@router.put("/order", response_model=FolderListResponse)
async def order_folders(
    order: FolderOrder,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Put one parent's folders in the order given (issue #481). A folder from
    elsewhere moves in, so dropping between two rows is one request."""
    check_parent(order.parent_folder_id, current_user, db)
    were_in_series = project_series.projects_in_series(current_user.id, db)
    for position, folder_id in enumerate(order.folder_ids):
        folder = get_user_folder(folder_id, current_user, db)
        if order.parent_folder_id is not None and order.parent_folder_id in descendant_ids(folder.id, current_user, db):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A folder cannot be moved into itself or one of its own subfolders"
            )
        folder.parent_folder_id = order.parent_folder_id
        folder.position = position
        db.flush()
    db.expire_all()
    project_series.follow_folders(current_user.id, db, were_in_series)
    db.commit()
    return await list_folders(current_user, db)


@router.put("/{folder_id}", response_model=FolderResponse)
async def update_folder(
    folder_id: int,
    update: FolderUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Rename, reorder, recolour or move a folder, or turn a series into a plain
    folder and back. A folder cannot move into itself or its own subfolders.
    The Series field of the projects inside follows."""
    folder = get_user_folder(folder_id, current_user, db)
    were_in_series = project_series.projects_in_series(current_user.id, db)
    if update.kind is not None and update.kind != folder.kind:
        folder.kind = update.kind
        # Turning a series into a plain folder leaves its videos' series name as typed text
        were_in_series = set()
        if update.kind == project_series.SERIES and folder.colour is None:
            folder.colour = project_series.next_colour(current_user.id, db)
    if update.colour is not None:
        folder.colour = update.colour
    if update.name is not None:
        folder.name = update.name.strip()
    if update.position is not None:
        folder.position = update.position
    if "parent_folder_id" in update.model_fields_set:
        new_parent = update.parent_folder_id
        check_parent(new_parent, current_user, db)
        if new_parent is not None and new_parent in descendant_ids(folder.id, current_user, db):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A folder cannot be moved into itself or one of its own subfolders"
            )
        folder.parent_folder_id = new_parent
    db.flush()
    db.expire_all()
    project_series.follow_folders(current_user.id, db, were_in_series)
    db.commit()
    db.refresh(folder)
    return folder


@router.delete("/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(
    folder_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Delete a folder and its subfolders; their storyboards move to the root
    and keep the series name they had."""
    get_user_folder(folder_id, current_user, db)
    doomed = descendant_ids(folder_id, current_user, db)
    db.query(Storyboard).filter(Storyboard.folder_id.in_(doomed)).update(
        {Storyboard.folder_id: None}, synchronize_session=False
    )
    db.query(ProjectFolder).filter(ProjectFolder.id.in_(doomed)).delete(synchronize_session=False)
    db.commit()
    logger.info(f"Folder {folder_id} and {len(doomed) - 1} subfolder(s) deleted by user {current_user.id}")
