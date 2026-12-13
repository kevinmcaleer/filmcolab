"""
Creative direction (issue #455): a project's locked creative decisions and
decision log, which every agent and assistant is given before anything else.

A person can lock a field; after that an assistant or agent may read it and
add decision log rows but not change it. Locking a field, and choosing a
hook or thumbnail, adds a row to the log by itself. Empty fields fall back
to the owner's channel profile.
"""
from datetime import datetime, timezone
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import ChannelProfile, CreativeDecision, CreativeDirection, Storyboard
from app.services.publish_pack import agent_mentions

# (field, label), in the order the page and the markdown show them
FIELDS = [
    ("working_title", "Working title"),
    ("ab_title", "A/B title"),
    ("title_shortlist", "Title shortlist"),
    ("pillar", "Pillar"),
    ("audience", "Audience"),
    ("tone", "Tone"),
    ("mention_limits", "Mention limits"),
    ("hook", "Hook"),
    ("thumbnail", "Thumbnail concept"),
    ("notes", "Notes"),
]
FIELD_NAMES = [name for name, _ in FIELDS]
LABELS = dict(FIELDS)
# Choosing one of these is a decision in itself
CHOICES = {"hook": "Chose the hook", "thumbnail": "Chose the thumbnail concept"}

PERSON = "person"


class LockedField(Exception):
    """An assistant or agent tried to change a field a person locked."""


class PeopleOnly(Exception):
    """Only a person can lock or unlock a field."""


def direction_of(db: Session, storyboard: Storyboard) -> Optional[CreativeDirection]:
    return db.query(CreativeDirection).filter(CreativeDirection.storyboard_id == storyboard.id).first()


def profile_of(db: Session, user_id: int) -> Optional[ChannelProfile]:
    return db.query(ChannelProfile).filter(ChannelProfile.user_id == user_id).first()


def profile_dict(profile: Optional[ChannelProfile]) -> dict:
    return {
        "voice": profile.voice if profile else None,
        "pillars": list(profile.pillars or []) if profile else [],
        "audiences": list(profile.audiences or []) if profile else [],
        "notes": profile.notes if profile else None,
    }


def fields_of(direction: Optional[CreativeDirection]) -> dict:
    values = {name: getattr(direction, name) if direction else None for name in FIELD_NAMES}
    values["title_shortlist"] = list(values["title_shortlist"] or [])
    return values


def locked_of(direction: Optional[CreativeDirection]) -> List[str]:
    return [name for name in (direction.locked or []) if name in LABELS] if direction else []


def _short(value) -> str:
    text = " / ".join(value) if isinstance(value, list) else str(value or "")
    text = " ".join(text.split())
    return text if len(text) <= 120 else text[:119] + "…"


def add_decision(db: Session, storyboard: Storyboard, decision: str, why: Optional[str], decided_by: str,
                 source: str, now: Optional[datetime] = None) -> CreativeDecision:
    row = CreativeDecision(storyboard_id=storyboard.id, decision=decision.strip(), why=(why or "").strip() or None,
                           decided_by=decided_by, source=source, decided_at=now or datetime.now(timezone.utc))
    db.add(row)
    return row


def change_direction(db: Session, storyboard: Storyboard, changes: Dict[str, object], writer: str, source: str,
                     lock: List[str] = (), unlock: List[str] = (), log: bool = True) -> CreativeDirection:
    """
    Apply `changes` (field -> value) and lock or unlock fields, logging the
    decisions they make (unless `log` is off, as for an import that brings its
    own log). Raises PeopleOnly or LockedField before changing anything.
    Commits.
    """
    direction = direction_of(db, storyboard)
    locked = set(locked_of(direction))
    is_person = source == PERSON
    if (lock or unlock) and not is_person:
        raise PeopleOnly()
    if not is_person:
        refused = [name for name, value in changes.items()
                   if name in locked and value != fields_of(direction).get(name)]
        if refused:
            raise LockedField(", ".join(LABELS[name].lower() for name in refused))
    if direction is None:
        direction = CreativeDirection(storyboard_id=storyboard.id, locked=[])
        db.add(direction)
    for name, value in changes.items():
        before = getattr(direction, name)
        if log and name in CHOICES and value and value != before:
            add_decision(db, storyboard, f"{CHOICES[name]}: {_short(value)}", None, writer, source)
        setattr(direction, name, value)
    for name in unlock:
        if name in locked:
            locked.discard(name)
            if log:
                add_decision(db, storyboard, f"Unlocked the {LABELS[name].lower()}", None, writer, source)
    for name in lock:
        if name not in locked:
            locked.add(name)
            if log:
                add_decision(db, storyboard, f"Locked the {LABELS[name].lower()}: {_short(getattr(direction, name))}",
                             None, writer, source)
    direction.locked = [name for name in FIELD_NAMES if name in locked]
    direction.updated_by = writer
    db.commit()
    db.refresh(direction)
    return direction


def agent_context(db: Session, storyboard: Storyboard) -> dict:
    """
    What an agent or assistant is given before anything else: the creative
    direction with empty fields filled from the channel profile, which fields
    are locked, and the decision log.
    """
    direction = direction_of(db, storyboard)
    profile = profile_dict(profile_of(db, storyboard.user_id))
    values = fields_of(direction)
    if not values["pillar"] and profile["pillars"]:
        values["pillar"] = profile["pillars"][0]
    if not values["audience"] and profile["audiences"]:
        values["audience"] = profile["audiences"][0]
    if not values["tone"] and profile["voice"]:
        values["tone"] = profile["voice"]
    return {
        "creative_direction": values,
        "locked": locked_of(direction),
        "channel_profile": profile,
        "decisions": [decision_dict(row) for row in storyboard.creative_decisions],
        # A sponsor's or client's must-haves for the description, blog post and social posts (issue #458)
        "required_mentions": agent_mentions(storyboard),
        "rule": "Honour every locked field. Add a decision row when you settle something; never change a locked field. "
                "Put every required mention in the places it names.",
    }


def decision_dict(row: CreativeDecision) -> dict:
    return {"id": row.id, "decision": row.decision, "why": row.why, "decided_by": row.decided_by,
            "source": row.source, "decided_at": row.decided_at}


def direction_markdown(storyboard: Storyboard, direction: Optional[CreativeDirection],
                       decisions: List[CreativeDecision]) -> str:
    """The creative direction as a note in the vault's shape (00 Creative Direction)."""
    values = fields_of(direction)
    locked = set(locked_of(direction))

    def line(name):
        value = values[name]
        mark = " (locked)" if name in locked else ""
        return f"- **{LABELS[name]}{mark}:** {value}" if value else None

    parts = [f"# Creative Direction — {storyboard.title}", "",
             "> Locked creative decisions for this video. Every agent reads this first.", "",
             "## Locked title"]
    parts += [text for text in (line("working_title"), line("ab_title")) if text]
    if values["title_shortlist"]:
        parts += ["", "### Title shortlist"] + [f"{n}. {title}" for n, title in enumerate(values["title_shortlist"], 1)]
    for heading, names in (("Pillar & audience", ["pillar", "audience"]), ("Tone", ["tone"]),
                           ("Mention caps & do-not-mention", ["mention_limits"]),
                           ("Chosen options", ["hook", "thumbnail"]), ("Notes", ["notes"])):
        lines = [text for text in (line(name) for name in names) if text]
        if lines:
            parts += ["", f"## {heading}"] + lines
    parts += ["", "## Decision Log", "", "| Date | Decision | By | Why |", "|---|---|---|---|"]
    for row in decisions:
        when = row.decided_at.strftime("%Y-%m-%d") if row.decided_at else ""
        cells = [when, row.decision, row.decided_by or "", row.why or ""]
        parts.append("| " + " | ".join(cell.replace("|", "\\|").replace("\n", " ") for cell in cells) + " |")
    return "\n".join(parts) + "\n"
