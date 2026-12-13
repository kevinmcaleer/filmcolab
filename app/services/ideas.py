"""
Ideas bank (issue #453): views, sorting and turning an idea into a project.

A person has hundreds of ideas, so the list is filtered and sorted in
Python over their own ideas rather than in SQL (topics are JSON).
"""
from datetime import datetime, timezone
from typing import Iterable, List, Optional

from sqlalchemy.orm import Session

from app.models import Idea, Storyboard

STATUSES = ["draft", "open", "in_progress", "done", "dropped"]
PRIORITIES = ["high", "medium", "low"]
VIEWS = ["best", "open", "drafts", "done", "all"]
SORTS = ["rating", "priority", "date", "rank"]
BEST_RATING = 4

PRIORITY_ORDER = {name: index for index, name in enumerate(PRIORITIES)}


def in_view(idea: Idea, view: str) -> bool:
    if view == "best":
        return (idea.rating or 0) >= BEST_RATING and idea.status not in ("done", "dropped")
    if view == "open":
        return idea.status in ("open", "in_progress")
    if view == "drafts":
        return idea.status == "draft"
    if view == "done":
        return idea.status in ("done", "dropped")
    return True


def _when(idea: Idea) -> float:
    moment = idea.created_at
    if idea.idea_date:
        moment = datetime(idea.idea_date.year, idea.idea_date.month, idea.idea_date.day, tzinfo=timezone.utc)
    if moment is None:
        return 0
    return (moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)).timestamp()


def sort_key(sort: str):
    """Best first: starred ideas lead, then the chosen order, newest breaking ties."""
    if sort == "priority":
        return lambda idea: (not idea.starred, PRIORITY_ORDER.get(idea.priority, 9), -(idea.rating or 0), -_when(idea))
    if sort == "date":
        return lambda idea: (-_when(idea), idea.id)
    if sort == "rank":
        return lambda idea: (idea.rank is None, idea.rank or 0, -(idea.rating or 0))
    return lambda idea: (not idea.starred, -(idea.rating or 0), PRIORITY_ORDER.get(idea.priority, 9), -_when(idea))


def matches(idea: Idea, topic: Optional[str], series: Optional[str], query: Optional[str]) -> bool:
    if topic and topic.lower() not in [t.lower() for t in (idea.topics or [])]:
        return False
    if series and (idea.series or "").lower() != series.lower():
        return False
    if query:
        text = f"{idea.title}\n{idea.body}".lower()
        if not all(word in text for word in query.lower().split()):
            return False
    return True


def list_ideas(db: Session, user_id: int, view: str = "all", sort: str = "rating", topic: Optional[str] = None,
               series: Optional[str] = None, query: Optional[str] = None) -> List[Idea]:
    ideas = db.query(Idea).filter(Idea.user_id == user_id).all()
    chosen = [idea for idea in ideas if in_view(idea, view) and matches(idea, topic, series, query)]
    return sorted(chosen, key=sort_key(sort))


def counts(ideas: Iterable[Idea]) -> dict:
    ideas = list(ideas)
    return {view: sum(in_view(idea, view) for idea in ideas) for view in VIEWS}


def facets(ideas: Iterable[Idea]) -> dict:
    """Every topic and series in use, for the filters."""
    topics, series = set(), set()
    for idea in ideas:
        topics.update(t for t in (idea.topics or []) if t)
        if idea.series:
            series.add(idea.series)
    return {"topics": sorted(topics, key=str.lower), "series": sorted(series, key=str.lower)}


def project_description(idea: Idea) -> Optional[str]:
    """The first paragraph of the idea's text, as the project's description."""
    for paragraph in (idea.body or "").split("\n\n"):
        text = " ".join(line.strip() for line in paragraph.splitlines() if not line.strip().startswith("#")).strip()
        if text:
            return text[:1000]
    return None


def mark_done_for(db: Session, storyboard: Storyboard) -> None:
    """Finishing a project (Learn, or archived) marks the idea it came from done."""
    for idea in db.query(Idea).filter(Idea.storyboard_id == storyboard.id, Idea.status != "done"):
        idea.status = "done"
