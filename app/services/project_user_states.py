"""
Pins and last-opened times, kept per person (issue #478). See
app/models/project_user_state.py.
"""
from datetime import datetime, timezone
from typing import List

from sqlalchemy import and_, func
from sqlalchemy.orm import Query, Session

from app.models import ProjectUserState, Storyboard, User


def state_for(storyboard: Storyboard, user: User, db: Session) -> ProjectUserState:
    """This person's row for the project, made if it is not there yet."""
    state = db.query(ProjectUserState).filter(
        ProjectUserState.user_id == user.id, ProjectUserState.storyboard_id == storyboard.id
    ).first()
    if state is None:
        state = ProjectUserState(user_id=user.id, storyboard_id=storyboard.id)
        db.add(state)
    return state


def mark_opened(storyboard: Storyboard, user: User, db: Session) -> None:
    """Note that this person has just opened the project."""
    now = datetime.now(timezone.utc)
    state_for(storyboard, user, db).last_opened_at = now
    if storyboard.user_id == user.id:
        # Kept for projects whose owner has no row yet
        storyboard.last_accessed_at = now


def set_pinned(storyboard: Storyboard, user: User, pinned: bool, db: Session) -> ProjectUserState:
    """Pin or unpin the project for this person. Pinning again keeps its place."""
    state = state_for(storyboard, user, db)
    if pinned and state.pinned_at is None:
        state.pinned_at = datetime.now(timezone.utc)
    if not pinned:
        state.pinned_at = None
    return state


def last_opened(storyboards: Query, user: User) -> Query:
    """Order projects by when this person last opened them, newest first.

    A project they have not opened since pins arrived falls back to the time
    its owner last opened it.
    """
    mine = and_(ProjectUserState.storyboard_id == Storyboard.id, ProjectUserState.user_id == user.id)
    opened = func.coalesce(ProjectUserState.last_opened_at, Storyboard.last_accessed_at)
    return storyboards.outerjoin(ProjectUserState, mine).order_by(opened.desc().nullslast(), Storyboard.id.desc())


def add_user_states(responses: List, user: User, db: Session) -> None:
    """Fill in each listed project's pin and last-opened time for this person, in one query."""
    by_id = {response.id: response for response in responses}
    if not by_id:
        return
    states = db.query(ProjectUserState).filter(
        ProjectUserState.user_id == user.id, ProjectUserState.storyboard_id.in_(by_id)
    )
    for state in states:
        by_id[state.storyboard_id].pinned = state.pinned_at is not None
        by_id[state.storyboard_id].opened_at = state.last_opened_at
