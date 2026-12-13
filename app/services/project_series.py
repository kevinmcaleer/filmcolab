"""
Series and seasons (issue #480). A top-level folder is a series unless it was
made a plain folder; a folder inside a series is a season. A project filed in
a series takes the series' name in its Series field, so grouping by series on
the Performance page follows where the project is filed.
"""
from typing import Iterable, Optional, Set

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import ProjectFolder, Storyboard

SERIES = "series"
FOLDER = "folder"
COLOURS = 8
SERIES_NAME_LENGTH = 120  # storyboards.series


def next_colour(user_id: int, db: Session) -> int:
    """The scene colour the user's series have used least, lowest first."""
    used = [colour for (colour,) in db.query(ProjectFolder.colour).filter(
        ProjectFolder.user_id == user_id, ProjectFolder.parent_folder_id.is_(None),
        ProjectFolder.kind == SERIES, ProjectFolder.colour.isnot(None))]
    return min(range(1, COLOURS + 1), key=lambda colour: (used.count(colour), colour))


def series_name(folder: Optional[ProjectFolder]) -> Optional[str]:
    """The name a project filed in this folder carries as its series."""
    series = folder.series_folder if folder else None
    return series.name[:SERIES_NAME_LENGTH] if series else None


def filed(user_id: int, db: Session) -> Iterable[Storyboard]:
    """The user's own projects that are in a folder."""
    return db.query(Storyboard).filter(Storyboard.user_id == user_id, Storyboard.folder_id.isnot(None)).all()


def projects_in_series(user_id: int, db: Session) -> Set[int]:
    """Ids of the user's projects filed in a series, to compare after a change."""
    return {project.id for project in filed(user_id, db) if series_name(project.folder)}


def follow_folders(user_id: int, db: Session, were_in_series: Iterable[int] = ()) -> None:
    """Make each filed project's Series field say the series it is in. A project
    in were_in_series that is no longer in one loses the name; any other
    project outside a series keeps whatever was typed."""
    left = set(were_in_series)
    for project in filed(user_id, db):
        name = series_name(project.folder)
        if name:
            project.series = name
        elif project.id in left:
            project.series = None


def file_project(project: Storyboard, folder: Optional[ProjectFolder]) -> None:
    """Move a project to a folder, or to the root with None; its Series field follows."""
    was = series_name(project.folder)
    if (folder.id if folder else None) != project.folder_id:
        project.series_position = None  # last in the folder it joins, until it is placed
    project.folder = folder
    project.folder_id = folder.id if folder else None
    now = series_name(folder)
    if now or was:
        project.series = now


def next_position(folder_id: int, db: Session) -> int:
    """The place after the last project of a folder: where a new episode goes."""
    last = db.query(func.max(Storyboard.series_position)).filter(Storyboard.folder_id == folder_id).scalar()
    count = db.query(func.count(Storyboard.id)).filter(Storyboard.folder_id == folder_id).scalar()
    return max(count, (last + 1) if last is not None else 0)


def order_projects(projects: Iterable[Storyboard], folder: Optional[ProjectFolder]) -> None:
    """File these projects in the folder, in this order (issue #482)."""
    for position, project in enumerate(projects):
        file_project(project, folder)
        project.series_position = position
