"""
Import from Obsidian (issue #461): an ideas folder becomes ideas, and a
video's production folder becomes a project with its script, creative
direction, decision log and documents.

The browser reads the folder the person picks and sends each file as
{path, text} (notes) or {path, data} (pictures, base64). `plan_*` says what
each file would become without changing anything; `import_*` does it.
Importing again updates what the last import made, or skips it.
"""
import base64
import binascii
import logging
import re
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field as dc_field
from datetime import datetime, time, timezone
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import CreativeDecision, Idea, ProjectDocument, Storyboard, User
from app.services import document_kinds as kinds
from app.services import obsidian_notes as notes
from app.services import script_checks as checks
from app.services.card_pictures import KEY_PREFIX, PictureError, prepare_picture
from app.services.creative_direction import add_decision, change_direction
from app.services.media_storage import get_storage, work_dir
from app.services.project_documents import create_document, document_of_kind, save_document, writer_of

logger = logging.getLogger(__name__)

MAX_FILES = 3000
MAX_NOTE_CHARS = 1_000_000
PICTURE_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp")
SKIPPED_FOLDERS = (".obsidian", ".trash", "__macosx", ".git")
KIND_WORDS = {
    "script": "The script", "creative_direction": "Creative direction and decision log",
    "dashboard": "A note called Dashboard", "skip": "Left out (navigation)",
}


@dataclass
class VaultFile:
    path: str
    text: Optional[str] = None
    data: Optional[bytes] = None

    @property
    def name(self) -> str:
        return self.path.rsplit("/", 1)[-1]

    @property
    def folder(self) -> str:
        return self.path.rsplit("/", 1)[0] if "/" in self.path else ""

    @property
    def is_note(self) -> bool:
        return self.path.lower().endswith(".md")

    @property
    def is_picture(self) -> bool:
        return self.path.lower().endswith(PICTURE_SUFFIXES)


class VaultImportError(ValueError):
    """A request we can't import. The message is for people."""


def vault_files(items: List[dict]) -> List[VaultFile]:
    """Tidy the files the browser sent: forward slashes, no hidden or settings folders."""
    if len(items) > MAX_FILES:
        raise VaultImportError(f"That is {len(items)} files. Import at most {MAX_FILES} at a time.")
    files = []
    for item in items:
        path = re.sub(r"/+", "/", str(item.get("path") or "").replace("\\", "/")).strip("/")
        parts = path.lower().split("/")
        if not path or ".." in parts or any(part in SKIPPED_FOLDERS for part in parts):
            continue
        text, data = item.get("text"), None
        if item.get("data"):
            try:
                data = base64.b64decode(item["data"], validate=True)
            except (binascii.Error, ValueError):
                data = None
        if text is not None and len(text) > MAX_NOTE_CHARS:
            text = text[:MAX_NOTE_CHARS]
        files.append(VaultFile(path, text, data))
    return files


# ---- ideas ----

def idea_key(path: str) -> str:
    return "obsidian:" + path.lower()[:290]


def _existing_ideas(db: Session, user: User):
    ideas = db.query(Idea).filter(Idea.user_id == user.id).all()
    by_key = {idea.source_key: idea for idea in ideas if idea.source_key}
    by_title = {}
    for idea in ideas:
        if not idea.source_key:
            by_title.setdefault(idea.title.strip().lower(), idea)
    return by_key, by_title


def plan_ideas(db: Session, user: User, files: List[VaultFile], on_existing: str = "update") -> dict:
    by_key, by_title = _existing_ideas(db, user)
    items, counts = [], {"add": 0, "update": 0, "skip": 0}
    for file in files:
        if not file.is_note:
            items.append({"path": file.path, "action": "skip", "reason": "Not a note"})
            counts["skip"] += 1
            continue
        idea = notes.idea_from_note(file.name, file.text or "")
        existing = by_key.get(idea_key(file.path)) or by_title.get(idea["title"].lower())
        action = "add" if existing is None else ("update" if on_existing == "update" else "skip")
        counts[action] += 1
        items.append({"path": file.path, "title": idea["title"], "action": action, "status": idea["status"],
                      "warnings": idea["warnings"]})
    return {"what": "ideas", "items": items, "counts": counts,
            "warnings": sum(len(item.get("warnings", [])) for item in items)}


IDEA_FIELDS = ("title", "body", "status", "rating", "priority", "rank", "starred", "topics", "pillar", "audience",
               "difficulty", "series", "idea_date")


def import_ideas(db: Session, user: User, files: List[VaultFile], on_existing: str = "update") -> dict:
    plan = plan_ideas(db, user, files, on_existing)
    by_key, by_title = _existing_ideas(db, user)
    for file, item in zip(files, plan["items"]):
        if item["action"] == "skip":
            continue
        idea = notes.idea_from_note(file.name, file.text or "")
        values = {name: idea[name] for name in IDEA_FIELDS}
        values["topics"] = values["topics"] or None
        existing = by_key.get(idea_key(file.path)) or by_title.get(idea["title"].lower())
        if existing is None:
            existing = Idea(user_id=user.id)
            db.add(existing)
        elif existing.storyboard_id and values["status"] in ("draft", "open"):
            values["status"] = existing.status  # an idea that became a project stays in progress
        for name, value in values.items():
            setattr(existing, name, value)
        existing.source_key = idea_key(file.path)
    db.commit()
    logger.info("Imported ideas for user %s: %s", user.id, plan["counts"])
    return plan


# ---- production folders ----

@dataclass
class Production:
    folder: str
    title: str
    notes: List[VaultFile] = dc_field(default_factory=list)
    others: List[VaultFile] = dc_field(default_factory=list)


def _is_production_note(file: VaultFile) -> bool:
    kind, _ = notes.note_kind(file.name)
    return kind not in ("note", "skip") and bool(notes.NUMBERED.match(file.name))


def productions_in(files: List[VaultFile]) -> List[Production]:
    """
    The video folders in what was picked: a folder that holds a numbered
    stage note (`01 Script - X.md`) is one video; notes in folders under it
    belong to it. A pick with no numbered notes is one video, named after
    its top folder.
    """
    roots = sorted({file.folder for file in files if file.is_note and _is_production_note(file)},
                   key=lambda folder: (-folder.count("/"), folder))
    if not roots:
        top = files[0].path.split("/")[0] if files and "/" in files[0].path else "Imported video"
        roots = [top if any(f.path.startswith(top + "/") for f in files) else ""]
    found: "OrderedDict[str, Production]" = OrderedDict()
    for root in sorted(roots):
        found[root] = Production(root, (root.rsplit("/", 1)[-1] or "Imported video")[:255])
    for file in files:
        root = next((r for r in roots if r == "" or file.path.startswith(r + "/")), None)
        if root is None:
            continue
        production = found[root]
        (production.notes if file.is_note else production.others).append(file)
    for production in found.values():
        production.notes.sort(key=lambda file: file.path.lower())
    return list(found.values())


def _owned_project(db: Session, user: User, title: str) -> Optional[Storyboard]:
    return db.query(Storyboard).filter(Storyboard.user_id == user.id, Storyboard.title.ilike(title)) \
        .order_by(Storyboard.id).first()


def _picture_names(files: List[VaultFile]) -> Dict[str, VaultFile]:
    return {file.name.lower(): file for file in files if file.is_picture}


def _note_plan(production: Production, pictures: Dict[str, VaultFile]) -> List[dict]:
    """What each note in a video folder becomes, in folder order."""
    named = []
    for file in production.notes:
        kind, title = notes.note_kind(file.name)
        suffix = f" - {production.title}"
        if title.lower().endswith(suffix.lower()) and len(title) > len(suffix):
            title = title[:-len(suffix)].strip()
        named.append((file, kind, title))
    # Of two notes of a kind, the one with the shorter name is it; the other becomes a note
    main = {}
    for file, kind, _ in named:
        if kind not in ("note", "skip") and (kind not in main or len(file.name) < len(main[kind].name)):
            main[kind] = file
    items = []
    for file, kind, title in named:
        if kind not in ("note", "skip") and main[kind] is not file:
            kind, title = "note", notes.note_kind(file.name)[1]
        missing = [name for name in notes.pictures_in(file.text or "")
                   if name.rsplit("/", 1)[-1].lower() not in pictures]
        becomes = KIND_WORDS.get(kind) or (f"A note: {title}" if kind == "note" else kinds.label(kind))
        warnings = [f"Picture not in the folder: {name}" for name in missing]
        items.append({"path": file.path, "kind": kind, "title": title if kind == "note" else None,
                      "becomes": becomes, "warnings": warnings})
    for file in production.others:
        if not file.is_picture:
            items.append({"path": file.path, "kind": "skip", "becomes": "Left out (not a note or picture)",
                          "warnings": []})
    return items


def plan_productions(db: Session, user: User, files: List[VaultFile], on_existing: str = "update") -> dict:
    pictures = _picture_names(files)
    projects, counts = [], {"add": 0, "update": 0, "skip": 0}
    for production in productions_in(files):
        existing = _owned_project(db, user, production.title)
        action = "add" if existing is None else ("update" if on_existing == "update" else "skip")
        counts[action] += 1
        items = _note_plan(production, pictures)
        projects.append({"folder": production.folder, "title": production.title, "action": action,
                         "storyboard_id": existing.id if existing else None, "items": items,
                         "pictures": sum(len(notes.pictures_in(f.text or "")) for f in production.notes)})
    return {"what": "production", "projects": projects, "counts": counts,
            "warnings": sum(len(i["warnings"]) for p in projects for i in p["items"])}


def _body(text: str) -> str:
    _, body = notes.split_front_matter(text or "")
    return notes.strip_nav(body).strip() + "\n"


def _front_of(production: Production) -> dict:
    """Series and topics, from the first note that names them (the script, usually)."""
    ordered = sorted(production.notes, key=lambda f: (notes.note_kind(f.name)[0] != "script", f.path))
    series, topics = None, []
    for file in ordered:
        front, _ = notes.split_front_matter(file.text or "")
        series = series or notes.first(notes.as_list(notes.field(front, "series")))
        topics = topics or notes.as_list(notes.field(front, "topics"))
    return {"series": (series or None) and series[:100], "topics": topics}


class _Pictures:
    """Each picture a production's notes show, stored once, as `fc-picture:<key>`."""

    def __init__(self, storyboard_id: int, files: Dict[str, VaultFile], warnings: List[str]):
        self.storyboard_id, self.files, self.warnings, self.keys = storyboard_id, files, warnings, {}

    def relink(self, markdown: str) -> str:
        for name in notes.pictures_in(markdown):
            base = name.rsplit("/", 1)[-1].lower()
            if base in self.keys or base not in self.files:
                continue
            file = self.files[base]
            try:
                picture = prepare_picture(file.data or b"")
            except PictureError as exc:
                self.warnings.append(f"{file.name}: {exc}")
                continue
            key = f"{KEY_PREFIX}{self.storyboard_id}/doc-{uuid.uuid4().hex}.jpg"
            path = Path(work_dir()) / f"import-{uuid.uuid4().hex}.jpg"
            path.write_bytes(picture.data)
            get_storage().put(key, path, "image/jpeg")
            path.unlink(missing_ok=True)
            self.keys[base] = key
        return notes.relink_pictures(markdown, self.keys)


def _write_document(db: Session, storyboard: Storyboard, kind: str, title: Optional[str], markdown: str,
                    writer: str, source: str, user: User) -> None:
    if kind == "note":
        existing = db.query(ProjectDocument).filter(ProjectDocument.storyboard_id == storyboard.id,
                                                    ProjectDocument.kind == "note",
                                                    ProjectDocument.title == (title or "")[:200]).first()
    else:
        existing = document_of_kind(db, storyboard.id, kind)
    if existing is None:
        create_document(db, storyboard, kind, (title or "")[:200] or None, markdown, writer, source, user.id)
    else:
        save_document(db, existing, markdown, writer, source, user.id, keep_version=True)


def _import_direction(db: Session, storyboard: Storyboard, text: str, writer: str, source: str) -> int:
    parsed = notes.direction_from_note(text)
    fields = parsed["fields"]
    lock = ["working_title"] if fields.get("working_title") else []
    if fields:
        # The note brings its own decision log, so these changes don't add to it
        change_direction(db, storyboard, fields, writer, source, lock=lock, log=False)
    known = {row.decision.strip().lower() for row in
             db.query(CreativeDecision).filter(CreativeDecision.storyboard_id == storyboard.id).all()}
    added = 0
    for row in parsed["decisions"]:
        if row["decision"].lower() in known:
            continue
        when = datetime.combine(row["date"], time(12), tzinfo=timezone.utc) if row["date"] else None
        add_decision(db, storyboard, row["decision"], row["why"], row["decided_by"] or writer, source, now=when)
        known.add(row["decision"].lower())
        added += 1
    db.commit()
    return added


async def import_productions(db: Session, user: User, files: List[VaultFile], on_existing: str = "update") -> dict:
    from app.api.storyboard_schemas import MAX_TAGS, StoryboardCreate
    from app.api.storyboards import create_storyboard
    from app.services.script_sync import write_script

    plan = plan_productions(db, user, files, on_existing)
    pictures = _picture_names(files)
    writer, source = writer_of(user)
    for production, project in zip(productions_in(files), plan["projects"]):
        if project["action"] == "skip":
            continue
        warnings = project.setdefault("warnings", [])
        storyboard = db.get(Storyboard, project["storyboard_id"]) if project["storyboard_id"] else None
        if storyboard is None:
            front = _front_of(production)
            has_script = any(item["kind"] == "script" for item in project["items"])
            try:
                storyboard = await create_storyboard(StoryboardCreate(
                    title=production.title, stage="script" if has_script else "develop", series=front["series"],
                    tags=front["topics"][:MAX_TAGS] or None), current_user=user, db=db)
            except HTTPException as exc:
                project["action"] = "failed"
                warnings.append(str(exc.detail))
                continue
            project["storyboard_id"] = storyboard.id
        relinker = _Pictures(storyboard.id, pictures, warnings)
        by_path = {file.path: file for file in production.notes}
        for item in project["items"]:
            file = by_path.get(item["path"])
            if file is None or item["kind"] == "skip":
                continue
            markdown = relinker.relink(_body(file.text))
            if item["kind"] == "script":
                if markdown.strip():
                    await write_script(db, storyboard.id, markdown, user, keep_version=True)
            elif item["kind"] == "creative_direction":
                item["decisions"] = _import_direction(db, storyboard, file.text or "", writer, source)
                _write_document(db, storyboard, "note", "Creative direction (from Obsidian)", markdown,
                                writer, source, user)
            elif item["kind"] == "dashboard":
                _write_document(db, storyboard, "note", "Dashboard", markdown, writer, source, user)
            else:
                _write_document(db, storyboard, item["kind"], item.get("title"), markdown, writer, source, user)
                checks.from_document(db, storyboard, item["kind"], markdown, writer, source)
        logger.info("Imported %s into project %s for user %s", production.title, storyboard.id, user.id)
    return plan
