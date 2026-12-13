"""
Project documents (issue #454): reading, writing and keeping versions.

Before a save changes a document, the document as it was is kept as a
version. Saves close together by the same writer are one sitting, like the
script (#300); a save by someone or something else always keeps a version,
so an agent's rerun never replaces a person's edit without a way back.
"""
import re
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import ProjectDocument, ProjectDocumentVersion, Storyboard, User
from app.services import document_kinds as kinds

VERSION_GAP = timedelta(minutes=5)
VERSION_LIMIT = 50
SUMMARY_LENGTH = 160

PERSON = "person"
ASSISTANT = "assistant"
AGENT = "agent"


def _aware(moment: datetime) -> datetime:
    # SQLite gives back naive datetimes; they are UTC
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def writer_of(user: User) -> tuple:
    """(name, source) for a save: an API token's name means the user's assistant."""
    token_name = getattr(user, "api_token_name", None)
    if token_name:
        return token_name, ASSISTANT
    return user.username, PERSON


def ordered(documents: List[ProjectDocument]) -> List[ProjectDocument]:
    """Pipeline order by kind, then notes in their own order."""
    return sorted(documents, key=lambda doc: (kinds.ORDER.get(doc.kind, len(kinds.ORDER)), doc.position, doc.id))


def project_documents(db: Session, storyboard_id: int) -> List[ProjectDocument]:
    return ordered(db.query(ProjectDocument).filter(ProjectDocument.storyboard_id == storyboard_id).all())


def document_of_kind(db: Session, storyboard_id: int, kind: str) -> Optional[ProjectDocument]:
    return db.query(ProjectDocument).filter(ProjectDocument.storyboard_id == storyboard_id,
                                            ProjectDocument.kind == kind).order_by(ProjectDocument.id).first()


def create_document(db: Session, storyboard: Storyboard, kind: str, title: Optional[str], markdown: str,
                    writer: str, source: str, user_id: Optional[int]) -> ProjectDocument:
    """A new document; a kind's label is its title unless one is given. Commits."""
    now = datetime.now(timezone.utc)
    last = db.query(ProjectDocument.position).filter(ProjectDocument.storyboard_id == storyboard.id) \
        .order_by(ProjectDocument.position.desc()).first()
    document = ProjectDocument(
        storyboard_id=storyboard.id, kind=kind, title=(title or "").strip() or kinds.label(kind),
        position=(last.position + 1) if last else 0, markdown=markdown or "", updated_by=writer,
        updated_source=source, updated_by_user_id=user_id, created_at=now, updated_at=now)
    db.add(document)
    db.commit()
    db.refresh(document)
    return document


def save_document(db: Session, document: ProjectDocument, markdown: str, writer: str, source: str,
                  user_id: Optional[int], now: Optional[datetime] = None, keep_version: bool = False) -> None:
    """Store `markdown`, keeping the text it replaces as a version when that is due. Commits."""
    now = now or datetime.now(timezone.utc)
    previous = document.markdown or ""
    if previous != markdown:
        if previous.strip() and (keep_version or _version_due(db, document, writer, now)):
            db.add(ProjectDocumentVersion(document_id=document.id, markdown=previous,
                                          written_by=document.updated_by, created_at=now))
            db.flush()
            _drop_old_versions(db, document.id)
        document.markdown = markdown
        document.updated_by = writer
        document.updated_source = source
        document.updated_by_user_id = user_id
        document.updated_at = now
    db.commit()


def _version_due(db: Session, document: ProjectDocument, writer: str, now: datetime) -> bool:
    if document.updated_by != writer:
        return True
    latest = db.query(ProjectDocumentVersion).filter(ProjectDocumentVersion.document_id == document.id) \
        .order_by(ProjectDocumentVersion.created_at.desc(), ProjectDocumentVersion.id.desc()).first()
    last_change = latest.created_at if latest else document.created_at
    return now - _aware(last_change) > VERSION_GAP


def _drop_old_versions(db: Session, document_id: int) -> None:
    old = db.query(ProjectDocumentVersion.id).filter(ProjectDocumentVersion.document_id == document_id) \
        .order_by(ProjectDocumentVersion.created_at.desc(), ProjectDocumentVersion.id.desc()) \
        .offset(VERSION_LIMIT).all()
    if old:
        db.query(ProjectDocumentVersion).filter(ProjectDocumentVersion.id.in_([row.id for row in old])) \
            .delete(synchronize_session=False)


FRONT_MATTER = re.compile(r"\A---\n.*?\n---\n", re.S)
SKIPPED_LINE = re.compile(r"^(#|!\[\[|---|\||```|<)")
MARKUP = re.compile(r"[*_`]|\[\[|\]\]|^>\s*|^[-+] ")
LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")


def summary_of(markdown: str) -> str:
    """
    One line to show in the list: the first line of text that is not a
    heading, an embed, a rule or a table, without its markup.
    """
    body = FRONT_MATTER.sub("", markdown or "", count=1)
    for raw in body.splitlines():
        line = raw.strip()
        if not line or SKIPPED_LINE.match(line):
            continue
        text = MARKUP.sub("", LINK.sub(r"\1", line)).strip()
        if text:
            return text if len(text) <= SUMMARY_LENGTH else text[:SUMMARY_LENGTH - 1].rstrip() + "…"
    return ""
