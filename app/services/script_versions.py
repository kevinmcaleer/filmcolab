"""
Versions of a project's script (epic #303, issue #300).

Before a save changes the script, the script as it was is kept as a version,
credited to whoever saved it. Saves close together are one sitting: a new
version is kept only when the last one is more than VERSION_GAP old, so a
version is the script as it stood before each stretch of editing. The newest
VERSION_LIMIT are kept.
"""
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy.orm import Session

from app.models import ScriptVersion, Storyboard

VERSION_GAP = timedelta(minutes=5)
VERSION_LIMIT = 50


def _aware(moment: datetime) -> datetime:
    # SQLite gives back naive datetimes; they are UTC
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def save_script(db: Session, storyboard: Storyboard, markdown: str, user_id: Optional[int],
                now: Optional[datetime] = None, keep_version: bool = False) -> None:
    """
    Store `markdown` as the script, keeping the one it replaces as a version
    (always with `keep_version`, as when a version is restored). Commits.
    """
    now = now or datetime.now(timezone.utc)
    previous = storyboard.script_markdown
    if previous is not None and previous != markdown:
        latest = db.query(ScriptVersion).filter(ScriptVersion.storyboard_id == storyboard.id) \
            .order_by(ScriptVersion.created_at.desc(), ScriptVersion.id.desc()).first()
        if keep_version or latest is None or now - _aware(latest.created_at) > VERSION_GAP:
            db.add(ScriptVersion(storyboard_id=storyboard.id, markdown=previous,
                                 user_id=storyboard.script_saved_by, created_at=now))
            db.flush()
            _drop_old_versions(db, storyboard.id)
    storyboard.script_markdown = markdown
    storyboard.script_saved_by = user_id
    storyboard.script_saved_at = now
    db.commit()
    # Open editors see a change made outside the live script (#590)
    from app.services.live_script import stored_script_changed
    stored_script_changed(storyboard.id, markdown)


def _drop_old_versions(db: Session, storyboard_id: int) -> None:
    old = db.query(ScriptVersion.id).filter(ScriptVersion.storyboard_id == storyboard_id) \
        .order_by(ScriptVersion.created_at.desc(), ScriptVersion.id.desc()).offset(VERSION_LIMIT).all()
    if old:
        db.query(ScriptVersion).filter(ScriptVersion.id.in_([row.id for row in old])) \
            .delete(synchronize_session=False)
