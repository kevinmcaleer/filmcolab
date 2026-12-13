"""
A cut's transcript (issue #440).

Anyone on the project reads the transcript and downloads it as SRT or VTT
captions. Owners and editors start it, or start it again. Guest reviewers on
a review link never get it: these routes need a project member.
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.models import CutStatus, User, get_db
from app.services.cut_transcripts import TranscribeError, start_transcript, to_srt, to_vtt, transcription_on

router = APIRouter(tags=["cut transcripts"])


class TranscriptWord(BaseModel):
    word: str
    start: float
    end: float


class TranscriptResponse(BaseModel):
    """status is none until a transcript is asked for; available says whether this server transcribes."""
    status: str
    progress: int = 0
    available: bool
    language: Optional[str] = None
    engine: Optional[str] = None
    error: Optional[str] = None
    words: List[TranscriptWord] = []


def transcript_response(cut) -> TranscriptResponse:
    transcript = cut.transcript
    if transcript is None:
        return TranscriptResponse(status="none", available=transcription_on())
    return TranscriptResponse(
        status=transcript.status, progress=transcript.progress or 0, available=transcription_on(),
        language=transcript.language, engine=transcript.engine, error=transcript.error,
        words=(transcript.words or []) if transcript.status == "ready" else [],
    )


@router.get("/cuts/{cut_id}/transcript", response_model=TranscriptResponse)
async def get_transcript(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The cut's transcript, or how far it has got."""
    return transcript_response(await find_cut(cut_id, current_user, db))


@router.post("/cuts/{cut_id}/transcript", response_model=TranscriptResponse, status_code=status.HTTP_202_ACCEPTED)
async def make_transcript(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Transcribe the cut in the background (again, if it has a transcript)."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    if cut.status != CutStatus.READY:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="The cut has to finish processing before it can be transcribed.")
    if cut.transcript is not None and cut.transcript.status in ("queued", "running"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This cut is already being transcribed.")
    try:
        start_transcript(db, cut)
    except TranscribeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    db.refresh(cut)
    return transcript_response(cut)


def ready_words(cut) -> list:
    if cut.transcript is None or cut.transcript.status != "ready":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This cut has no transcript yet.")
    return cut.transcript.words or []


def caption_download(cut, text: str, extension: str, media_type: str) -> Response:
    name = f"{cut.title}.{extension}".replace('"', "")
    return Response(content=text, media_type=media_type,
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/cuts/{cut_id}/transcript.srt")
async def transcript_srt(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The transcript as SRT captions with the cut's real timings."""
    cut = await find_cut(cut_id, current_user, db)
    return caption_download(cut, to_srt(ready_words(cut)), "srt", "application/x-subrip")


@router.get("/cuts/{cut_id}/transcript.vtt")
async def transcript_vtt(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The transcript as WebVTT captions."""
    cut = await find_cut(cut_id, current_user, db)
    return caption_download(cut, to_vtt(ready_words(cut)), "vtt", "text/vtt")
