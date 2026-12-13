"""
Review cuts: upload a video to a project and play its web proxy (issue #236).

An upload is started with the file's name and size, then sent in chunks with
``PUT /api/cuts/{id}/chunks?offset=N``. Each chunk must start where the last
one ended, so a client that lost its connection asks for the cut, reads
``received_bytes`` and carries on from there. When the last byte arrives the
cut is queued for processing (see ``app.services.cut_processing``).

Owners and editors upload, rename and delete cuts; anyone on the project can
list and play them. Media URLs carry a short-lived token so ``<video>`` tags
can load them.
"""
import logging
from pathlib import Path
from dataclasses import asdict
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.cut_schemas import (
    ALLOWED_VIDEO_EXTENSIONS, ChapterEdit, CutCreate, CutFinal, CutResponse, CutUpdate, FinalCutReportResponse,
)
from app.api.dependencies import get_current_user
from app.models import Card, CardType, CollaborationRole, Cut, CutStatus, User, VideoNote, get_db
from app.services import cut_processing
from app.services.final_cut import can_be_final, final_cut_report, set_final
from app.services.media_storage import get_storage
from app.services.youtube_chapters import edit_chapter
from app.services.media_tokens import create_media_token, media_token_opens
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(tags=["cuts"])

MEDIA_KINDS = {
    "proxy": ("proxy_key", "video/mp4"),
    "poster": ("poster_key", "image/jpeg"),
    "filmstrip": ("filmstrip_key", "image/jpeg"),
}


def cut_response(cut: Cut, media_token: str = None) -> CutResponse:
    """A cut as the API shows it; media URLs only when it is ready."""
    response = CutResponse(
        id=cut.id,
        storyboard_id=cut.storyboard_id,
        title=cut.title,
        original_filename=cut.original_filename,
        status=cut.status.value,
        progress=cut.progress or 0,
        error=cut.error,
        size_bytes=cut.size_bytes,
        received_bytes=cut.received_bytes or 0,
        chunk_size=settings.CUT_CHUNK_SIZE,
        fps_num=cut.fps_num,
        fps_den=cut.fps_den,
        frame_count=cut.frame_count,
        duration_seconds=cut.duration_seconds,
        start_timecode=cut.start_timecode,
        width=cut.width,
        height=cut.height,
        filmstrip_frames=cut.filmstrip_frames,
        filmstrip_interval=cut.filmstrip_interval,
        uploaded_by=(cut.uploader.full_name or cut.uploader.username) if cut.uploader else None,
        created_at=cut.created_at,
        is_final=bool(cut.is_final),
    )
    if cut.status == CutStatus.READY:
        token = media_token or create_media_token(cut.id)
        for kind in MEDIA_KINDS:
            setattr(response, f"{kind}_url", f"/api/cuts/{cut.id}/media/{kind}?token={token}")
    return response


async def find_cut(cut_id: int, user: User, db: Session, require_editor: bool = False) -> Cut:
    """A cut on a project the user can open (or edit), or a 404/403."""
    from app.api.storyboards import get_user_storyboard
    cut = db.get(Cut, cut_id)
    if cut is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cut not found")
    await get_user_storyboard(cut.storyboard_id, user, db, require_editor=require_editor)
    return cut


def open_note_counts(cut_ids: List[int], user_id: int, db: Session) -> dict:
    """How many open notes (threads not yet done or set aside) the user can see on each cut (issue #432)."""
    if not cut_ids:
        return {}
    rows = db.query(VideoNote.cut_id, func.count(VideoNote.id)).filter(
        VideoNote.cut_id.in_(cut_ids), VideoNote.parent_id.is_(None), VideoNote.resolution.is_(None),
        or_(VideoNote.only_me.is_(False), VideoNote.user_id == user_id),
    ).group_by(VideoNote.cut_id).all()
    return dict(rows)


def default_title(filename: str) -> str:
    return Path(filename).stem.replace("_", " ").strip() or "Untitled cut"


@router.post("/storyboards/{storyboard_id}/cuts", response_model=CutResponse, status_code=status.HTTP_201_CREATED)
async def start_cut_upload(
    storyboard_id: int,
    body: CutCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Start uploading a video to a project as a new cut."""
    from app.api.storyboards import get_user_storyboard
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)

    if Path(body.filename).suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload an MP4 or MOV file. ProRes in a MOV file works too.",
        )
    if body.size > settings.CUT_MAX_SIZE:
        raise HTTPException(
            status_code=413,
            detail=f"This file is bigger than the {settings.CUT_MAX_SIZE // 1024 ** 3} GB limit for a cut.",
        )

    cut = Cut(
        storyboard_id=storyboard_id,
        uploaded_by=current_user.id,
        title=(body.title or "").strip() or default_title(body.filename),
        original_filename=Path(body.filename).name,
        content_type=body.content_type,
        size_bytes=body.size,
        status=CutStatus.UPLOADING,
    )
    db.add(cut)
    db.commit()
    db.refresh(cut)
    cut_processing.upload_path(cut.id).write_bytes(b"")
    logger.info("User %s started uploading cut %s (%s bytes)", current_user.id, cut.id, body.size)
    return cut_response(cut)


@router.get("/storyboards/{storyboard_id}/cuts", response_model=List[CutResponse])
async def list_cuts(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The project's cuts, newest first, each with how many open notes it has."""
    from app.api.storyboards import get_user_storyboard
    await get_user_storyboard(storyboard_id, current_user, db)
    cuts = db.query(Cut).filter(Cut.storyboard_id == storyboard_id).order_by(Cut.created_at.desc(), Cut.id.desc()).all()
    counts = open_note_counts([cut.id for cut in cuts], current_user.id, db)
    responses = [cut_response(cut) for cut in cuts]
    for response in responses:
        response.open_notes = counts.get(response.id, 0)
    return responses


@router.get("/cuts/{cut_id}", response_model=CutResponse)
async def get_cut(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """One cut, with how much has arrived and how processing is going."""
    return cut_response(await find_cut(cut_id, current_user, db))


@router.put("/cuts/{cut_id}/chunks", response_model=CutResponse)
async def upload_chunk(
    cut_id: int,
    request: Request,
    offset: int = Query(..., ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Add the next chunk of the file, starting at byte ``offset``."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    if cut.status != CutStatus.UPLOADING:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This cut has already been uploaded.")
    if offset != cut.received_bytes:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": "Send the chunk that starts at received_bytes.", "received_bytes": cut.received_bytes},
        )

    chunk = await read_chunk(request)
    if not chunk:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The chunk was empty.")
    if offset + len(chunk) > cut.size_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The chunk runs past the end of the file.")

    with cut_processing.upload_path(cut.id).open("r+b" if offset else "wb") as upload:
        upload.seek(offset)
        upload.write(chunk)
        upload.truncate()
    cut.received_bytes = offset + len(chunk)

    if cut.received_bytes == cut.size_bytes:
        cut.status = CutStatus.PROCESSING
        cut.progress = 0
        db.commit()
        cut_processing.enqueue_cut(cut.id)
        db.refresh(cut)
    else:
        db.commit()
    return cut_response(cut)


async def read_chunk(request: Request) -> bytes:
    """The request body, refusing anything over the chunk size."""
    limit = settings.CUT_CHUNK_SIZE
    body = bytearray()
    async for part in request.stream():
        body.extend(part)
        if len(body) > limit:
            raise HTTPException(
                status_code=413,
                detail=f"Send chunks of {limit} bytes or less.",
            )
    return bytes(body)


@router.patch("/cuts/{cut_id}", response_model=CutResponse)
async def rename_cut(
    cut_id: int,
    body: CutUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Rename a cut."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    cut.title = body.title.strip()
    db.commit()
    db.refresh(cut)
    return cut_response(cut)


@router.put("/cuts/{cut_id}/final", response_model=CutResponse)
async def mark_final(
    cut_id: int,
    body: CutFinal,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a cut as the project's final one (any other is unmarked), or unmark it (issue #438)."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    if body.final and not can_be_final(cut):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Only a cut that has finished processing can be the final one.")
    return cut_response(set_final(db, cut, body.final))


@router.get("/storyboards/{storyboard_id}/final-cut", response_model=Optional[FinalCutReportResponse])
async def get_final_cut(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The final cut's real length against the target and each section's planned time, or null."""
    from app.api.storyboards import get_user_storyboard
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return final_cut_response(db, storyboard, current_user)


def final_cut_response(db: Session, storyboard, user: User) -> Optional[FinalCutReportResponse]:
    from app.api.storyboards import get_storyboard_role
    can_edit = get_storyboard_role(storyboard, user, db) in (CollaborationRole.OWNER, CollaborationRole.EDITOR)
    report = final_cut_report(db, storyboard, user.words_per_minute or storyboard.words_per_minute, can_edit)
    return FinalCutReportResponse(**asdict(report)) if report else None


@router.put("/storyboards/{storyboard_id}/youtube-chapters/{card_id}",
            response_model=Optional[FinalCutReportResponse])
async def change_youtube_chapter(
    storyboard_id: int,
    card_id: int,
    body: ChapterEdit,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Rename a scene's YouTube chapter or leave it out, without changing the script (issue #439)."""
    from app.api.storyboards import get_user_storyboard
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    scene = db.get(Card, card_id)
    if scene is None or scene.storyboard_id != storyboard.id or scene.card_type != CardType.SCENE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That scene isn't in this project.")
    edit_chapter(db, storyboard, card_id, title=body.title, skip=body.skip)
    return final_cut_response(db, storyboard, current_user)


@router.delete("/cuts/{cut_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_cut(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Delete a cut and its files."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    delete_cut_files(cut)
    db.delete(cut)
    db.commit()


def delete_cut_files(cut: Cut) -> None:
    """Remove a cut's stored files and anything left in the work folder."""
    storage = get_storage()
    for key in (cut.source_key, cut.proxy_key, cut.poster_key, cut.filmstrip_key):
        if key:
            storage.delete(key)
    cut_processing.upload_path(cut.id).unlink(missing_ok=True)


@router.get("/cuts/{cut_id}/media/{kind}")
async def cut_media(cut_id: int, kind: str, token: str = Query(""), db: Session = Depends(get_db)):
    """A cut's proxy, poster or filmstrip. The proxy answers HTTP range requests."""
    if kind not in MEDIA_KINDS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such media")
    if not media_token_opens(token, cut_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This media link has expired. Reload the page.")

    cut = db.get(Cut, cut_id)
    column, media_type = MEDIA_KINDS[kind]
    key = getattr(cut, column, None) if cut else None
    if not key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This cut isn't ready yet")

    storage = get_storage()
    url = storage.url(key, settings.MEDIA_URL_HOURS * 3600)
    if url:
        return RedirectResponse(url, status_code=status.HTTP_302_FOUND)
    path = storage.local_path(key)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This cut's file is missing")
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "private, max-age=3600"})
