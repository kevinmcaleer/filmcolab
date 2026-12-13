"""
The publish pack (issue #458): the blog post, YouTube description, social
posts and newsletter in pipeline order (each links to the one before), the
required mentions a sponsor or client asks for checked against them, and
the blog post as a Jekyll draft.
"""
import re
from datetime import date
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import ProjectDocument, PublishedVideo, PublishRequirement, Storyboard
from app.services import document_kinds as kinds
from app.services.obsidian_notes import split_front_matter

PACK_KINDS = ["blog_post", "description", "social_posts", "newsletter"]
CHECKED_KINDS = ["description", "blog_post", "social_posts"]   # where a required mention goes unless told
MET, MISSING, NOT_WRITTEN = "met", "missing", "not_written"


def _plain(text: str) -> str:
    """Lower case, links without their scheme or trailing slash, runs of space as one."""
    text = (text or "").lower()
    text = re.sub(r"https?://(www\.)?", "", text)
    text = re.sub(r"/(?=[\s)\]>\"']|$)", "", text)
    return " ".join(text.split())


def mentioned(text: str, mention: str) -> bool:
    wanted = _plain(mention)
    return bool(wanted) and wanted in _plain(text)


def _documents(db: Session, storyboard_id: int) -> Dict[str, ProjectDocument]:
    found = {}
    for doc in db.query(ProjectDocument).filter(ProjectDocument.storyboard_id == storyboard_id,
                                                ProjectDocument.kind.in_(PACK_KINDS)) \
            .order_by(ProjectDocument.id).all():
        found.setdefault(doc.kind, doc)
    return found


def requirement_dict(requirement: PublishRequirement, documents: Dict[str, ProjectDocument]) -> dict:
    checks = {}
    for kind in requirement.places or CHECKED_KINDS:
        doc = documents.get(kind)
        if doc is None or not (doc.markdown or "").strip():
            checks[kind] = NOT_WRITTEN
        else:
            checks[kind] = MET if mentioned(doc.markdown, requirement.mention) else MISSING
    return {"id": requirement.id, "mention": requirement.mention, "places": requirement.places or CHECKED_KINDS,
            "note": requirement.note, "added_by": requirement.added_by, "checks": checks,
            "met": all(state == MET for state in checks.values())}


def pack(db: Session, storyboard: Storyboard) -> dict:
    documents = _documents(db, storyboard.id)
    items = []
    for kind in PACK_KINDS:
        doc = documents.get(kind)
        written = bool(doc and (doc.markdown or "").strip())
        items.append({"kind": kind, "label": kinds.label(kind), "document_id": doc.id if doc else None,
                      "status": (doc.status if written else "missing"),
                      "words": len((doc.markdown or "").split()) if doc else 0})
    requirements = [requirement_dict(r, documents) for r in storyboard.publish_requirements]
    return {"items": items, "requirements": requirements, "missing": missing_count(requirements),
            "chapters": final_cut_chapters(db, storyboard, documents.get("description"))}


def final_cut_chapters(db: Session, storyboard: Storyboard, description: Optional[ProjectDocument]) -> Optional[dict]:
    """YouTube chapters at the final cut's real times (#439), and whether the description has them yet."""
    from app.services.final_cut import final_cut
    from app.services.youtube_chapters import youtube_chapters
    cut = final_cut(db, storyboard.id)
    if cut is None:
        return None
    chapters = youtube_chapters(db, storyboard, cut)
    if not chapters.text:
        return None
    lines = chapters.text.splitlines()
    text = _plain(description.markdown if description else "")
    return {"cut_id": cut.id, "cut_title": cut.title, "text": chapters.text, "problems": chapters.problems,
            "in_description": all(_plain(line) in text for line in lines)}


def missing_count(requirements: List[dict]) -> int:
    """Required mentions not yet in a document that is written (a document still to write isn't a miss yet)."""
    return sum(any(state == MISSING for state in r["checks"].values()) for r in requirements)


def requirements_missing(db: Session, storyboard: Storyboard) -> int:
    if not storyboard.publish_requirements:
        return 0
    documents = _documents(db, storyboard.id)
    return missing_count([requirement_dict(r, documents) for r in storyboard.publish_requirements])


def agent_mentions(storyboard: Storyboard) -> List[dict]:
    """The required mentions, for an agent writing the publish pack."""
    return [{"mention": r.mention, "places": r.places or CHECKED_KINDS, "note": r.note}
            for r in storyboard.publish_requirements]


# ---- the blog post as a Jekyll draft ----

def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:80] or "post"


def _yaml(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return "[" + ", ".join(_yaml(item) for item in value) + "]"
    text = str(value)
    if re.search(r"[:#\[\]{},&*!|>'\"%@`]", text) or text != text.strip():
        return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return text


def main_video_id(db: Session, storyboard_id: int) -> Optional[str]:
    video = db.query(PublishedVideo).filter(PublishedVideo.storyboard_id == storyboard_id) \
        .order_by(PublishedVideo.is_main.desc(), PublishedVideo.id).first()
    return video.video_id if video else None


def jekyll_post(db: Session, storyboard: Storyboard, document: ProjectDocument, title: Optional[str],
                today: Optional[date] = None) -> Tuple[str, str]:
    """
    (file name, text) of the blog post as a Jekyll draft: its own front
    matter kept, with title, date, tags, cover, the video and
    `published: false` added where it has none.
    """
    front, body = split_front_matter(document.markdown or "")
    when = storyboard.target_publish_date or today or date.today()
    heading = re.match(r"\s*#\s+(.+)", body)
    title = title or (heading.group(1).strip() if heading else storyboard.title)
    video = main_video_id(db, storyboard.id)
    added = {"title": title, "date": when.isoformat(), "tags": list(storyboard.tags or [])}
    if video:
        added["cover"] = f"https://img.youtube.com/vi/{video}/maxresdefault.jpg"
        added["youtube"] = video
    added["published"] = False
    lowered = {key.lower() for key in front}
    original = (document.markdown or "").lstrip("﻿")
    kept = ""
    match = re.match(r"\A---\r?\n(.*?)\r?\n---\r?\n?", original, re.S)
    if match:
        kept = match.group(1).rstrip("\n") + "\n"
    extra = "".join(f"{key}: {_yaml(value)}\n" for key, value in added.items() if key not in lowered)
    text = f"---\n{kept}{extra}---\n\n{body.lstrip(chr(10))}"
    shown_date = str(front.get("date") or when.isoformat())[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", shown_date):
        shown_date = when.isoformat()
    return f"{shown_date}-{_slug(str(front.get('title') or title))}.md", text
