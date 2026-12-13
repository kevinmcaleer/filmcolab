"""
Project documents API (issue #454): a video's brief, research, outline and
the rest as markdown on the project. Anyone with access reads them; editors
and owners write. A pipeline step writes the document of its kind with
PUT .../documents/kind/{kind}, which keeps the text it replaces as a version.
"""
import logging
import re
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.document_schemas import (
    DocumentCreate, DocumentDetail, DocumentList, DocumentUpdate, DocumentVersionDetail,
    DocumentVersionSummary, DocumentWrite,
)
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import CollaborationRole, ProjectDocument, ProjectDocumentVersion, User, get_db
from app.services import document_kinds as kinds
from app.services import project_documents as docs
from app.services import script_checks as checks
from app.services.card_pictures import is_picture_key, picture_url

logger = logging.getLogger(__name__)

router = APIRouter(tags=["documents"])


def document_response(document: ProjectDocument, with_markdown: bool = False) -> dict:
    body = {
        "id": document.id, "kind": document.kind, "kind_label": kinds.label(document.kind),
        "group": kinds.GROUPS.get(document.kind, "notes"), "title": document.title, "status": document.status,
        "summary": docs.summary_of(document.markdown), "words": len((document.markdown or "").split()),
        "updated_by": document.updated_by, "updated_source": document.updated_source,
        "updated_at": document.updated_at, "versions": len(document.versions),
    }
    if with_markdown:
        body["markdown"] = document.markdown or ""
        body["pictures"] = picture_links(document.markdown)
    return body


PICTURE_REF = re.compile(r"fc-picture:([\w/.-]+)")


def picture_links(markdown: Optional[str]) -> Dict[str, str]:
    """Signed links for the pictures a document shows (`fc-picture:<key>`, from an import)."""
    return {key: picture_url(key) for key in PICTURE_REF.findall(markdown or "") if is_picture_key(key)}


def check_kind(kind: str) -> None:
    if not kinds.is_kind(kind):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                            detail=f"Unknown kind of document: {kind}. Use one of {', '.join(kinds.KIND_KEYS)}.")


def get_document(storyboard_id: int, document_id: int, db: Session) -> ProjectDocument:
    document = db.query(ProjectDocument).filter(ProjectDocument.id == document_id,
                                                ProjectDocument.storyboard_id == storyboard_id).first()
    if not document:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document


@router.get("/storyboards/{storyboard_id}/documents", response_model=DocumentList)
async def list_documents(storyboard_id: int, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """The project's documents in pipeline order, each with a one line summary."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    role = get_storyboard_role(storyboard, current_user, db)
    return {
        "documents": [document_response(doc) for doc in docs.project_documents(db, storyboard.id)],
        "kinds": kinds.kind_list(), "groups": kinds.GROUP_LABELS,
        "can_edit": role != CollaborationRole.VIEWER,
    }


@router.post("/storyboards/{storyboard_id}/documents", response_model=DocumentDetail,
             status_code=status.HTTP_201_CREATED)
async def create_document(storyboard_id: int, body: DocumentCreate, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """Start a document. A project has one of each kind, and any number of notes."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    check_kind(body.kind)
    if body.kind != kinds.NOTE and docs.document_of_kind(db, storyboard.id, body.kind):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail=f"This project already has a {kinds.label(body.kind).lower()}.")
    writer, source = docs.writer_of(current_user)
    document = docs.create_document(db, storyboard, body.kind, body.title, body.markdown, writer, source,
                                    current_user.id)
    return document_response(document, with_markdown=True)


@router.get("/storyboards/{storyboard_id}/documents/kind/{kind}", response_model=DocumentDetail)
async def read_document_of_kind(storyboard_id: int, kind: str, current_user: User = Depends(get_current_user),
                                db: Session = Depends(get_db)):
    """The project's document of one kind (the first note, for notes)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    check_kind(kind)
    document = docs.document_of_kind(db, storyboard.id, kind)
    if not document:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail=f"This project has no {kinds.label(kind).lower()} yet.")
    return document_response(document, with_markdown=True)


@router.put("/storyboards/{storyboard_id}/documents/kind/{kind}", response_model=DocumentDetail)
async def write_document_of_kind(storyboard_id: int, kind: str, body: DocumentWrite,
                                 current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Write the whole document of one kind, making it if the project has none.
    The text it replaces is kept as a version, so a rerun never loses an edit.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    check_kind(kind)
    writer, source = docs.writer_of(current_user)
    # A Revise verdict holds what agents write for Publish (issue #457)
    if kinds.GROUPS.get(kind) == "publish" and source != docs.PERSON and checks.publish_held(db, storyboard.id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=checks.HOLD_MESSAGE)
    document = docs.document_of_kind(db, storyboard.id, kind)
    if not document:
        document = docs.create_document(db, storyboard, kind, body.title, body.markdown, writer, source,
                                        current_user.id)
    else:
        if body.title and body.title.strip():
            document.title = body.title.strip()
        docs.save_document(db, document, body.markdown, writer, source, current_user.id)
    if body.status:
        document.status = body.status
        db.commit()
    # A fact check's table and an impact score's verdict become findings and the score
    checks.from_document(db, storyboard, kind, body.markdown, writer, source)
    db.refresh(document)
    return document_response(document, with_markdown=True)


@router.get("/storyboards/{storyboard_id}/documents/{document_id}", response_model=DocumentDetail)
async def read_document(storyboard_id: int, document_id: int, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    await get_user_storyboard(storyboard_id, current_user, db)
    return document_response(get_document(storyboard_id, document_id, db), with_markdown=True)


@router.put("/storyboards/{storyboard_id}/documents/{document_id}", response_model=DocumentDetail)
async def update_document(storyboard_id: int, document_id: int, body: DocumentUpdate,
                          current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Change a document's text, title or status; what is left out is kept."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    document = get_document(storyboard_id, document_id, db)
    if body.title is not None:
        document.title = body.title.strip() or document.title
    if body.status is not None:
        document.status = body.status
    if body.markdown is not None:
        writer, source = docs.writer_of(current_user)
        docs.save_document(db, document, body.markdown, writer, source, current_user.id)
    else:
        db.commit()
    db.refresh(document)
    return document_response(document, with_markdown=True)


@router.delete("/storyboards/{storyboard_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(storyboard_id: int, document_id: int, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    db.delete(get_document(storyboard_id, document_id, db))
    db.commit()


def version_summary(version: ProjectDocumentVersion) -> dict:
    return {"id": version.id, "created_at": version.created_at, "author": version.written_by,
            "lines": len(version.markdown.splitlines())}


def get_version(document: ProjectDocument, version_id: int, db: Session) -> ProjectDocumentVersion:
    version = db.query(ProjectDocumentVersion).filter(ProjectDocumentVersion.id == version_id,
                                                      ProjectDocumentVersion.document_id == document.id).first()
    if not version:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found")
    return version


@router.get("/storyboards/{storyboard_id}/documents/{document_id}/versions",
            response_model=list[DocumentVersionSummary])
async def list_versions(storyboard_id: int, document_id: int, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """Earlier versions of a document, newest first."""
    await get_user_storyboard(storyboard_id, current_user, db)
    return [version_summary(v) for v in get_document(storyboard_id, document_id, db).versions]


@router.get("/storyboards/{storyboard_id}/documents/{document_id}/versions/{version_id}",
            response_model=DocumentVersionDetail)
async def read_version(storyboard_id: int, document_id: int, version_id: int,
                       current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    await get_user_storyboard(storyboard_id, current_user, db)
    version = get_version(get_document(storyboard_id, document_id, db), version_id, db)
    return {**version_summary(version), "markdown": version.markdown}


@router.post("/storyboards/{storyboard_id}/documents/{document_id}/versions/{version_id}/restore",
             response_model=DocumentDetail)
async def restore_version(storyboard_id: int, document_id: int, version_id: int,
                          current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Put a version back; the text it replaces is kept as a version too."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    document = get_document(storyboard_id, document_id, db)
    version = get_version(document, version_id, db)
    writer, source = docs.writer_of(current_user)
    docs.save_document(db, document, version.markdown, writer, source, current_user.id, keep_version=True)
    db.refresh(document)
    return document_response(document, with_markdown=True)


@router.get("/storyboards/{storyboard_id}/download/notes")
async def download_notes(storyboard_id: int, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """
    The project as a zip of markdown notes in an Obsidian production
    folder's shape (issue #462): creative direction, script, each document
    by its vault number, notes and the pictures they show. The Obsidian
    import reads it back.
    """
    from fastapi.responses import Response
    from urllib.parse import quote

    from app.services.project_download import project_zip
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    name, data = project_zip(db, storyboard)
    return Response(content=data, media_type="application/zip", headers={
        "Content-Disposition": f"attachment; filename=\"{name.encode('ascii', 'replace').decode().replace('?', '_')}\"; "
                               f"filename*=UTF-8''{quote(name)}"})
