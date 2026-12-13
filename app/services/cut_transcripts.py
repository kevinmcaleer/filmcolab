"""
Transcribe a cut (issue #440): every word said, with its start and end.

The app runs one uvicorn worker, so transcription never runs in a request.
``enqueue_transcript`` hands the cut to a single background thread, which
pulls the audio out of the stored source with ffmpeg (16 kHz mono WAV) and
runs the speech engine on it, writing progress to the transcript as it goes.

The engine is chosen by ``TRANSCRIBE_ENGINE``: ``faster-whisper`` runs
Whisper on this server's CPU (model ``TRANSCRIBE_MODEL``, downloaded on first
use); ``off`` turns transcription off, for self-hosted installs that don't
want it. An engine is a function ``(wav_path, on_progress) -> (language,
words)``, so tests and other engines can stand in.

Captions (SRT and VTT) group the words into cues of at most two short lines
and a few seconds, breaking at pauses and sentence ends.
"""
import logging
import subprocess
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import Cut, CutTranscript
from app.services.media_storage import work_dir
from config.settings import settings

logger = logging.getLogger(__name__)

Word = dict  # {"word": str, "start": float, "end": float}
Engine = Callable[[Path, Callable[[int], None]], Tuple[Optional[str], List[Word]]]

# Caption cues
CUE_MAX_CHARS = 84
CUE_MAX_SECONDS = 6.0
CUE_PAUSE_SECONDS = 0.8
SENTENCE_ENDS = (".", "?", "!")


class TranscribeError(Exception):
    """Transcription can't run; the message is for the person."""


def engine_name() -> str:
    return (settings.TRANSCRIBE_ENGINE or "off").strip().lower()


def transcription_on() -> bool:
    return engine_name() != "off"


def audio_command(source: str, target: Path) -> list:
    """ffmpeg arguments for the cut's audio as 16 kHz mono WAV, which Whisper reads."""
    return [settings.FFMPEG_PATH, "-y", "-v", "error", "-i", source, "-vn", "-ac", "1", "-ar", "16000",
            "-c:a", "pcm_s16le", str(target)]


def faster_whisper_engine(wav: Path, on_progress: Callable[[int], None]) -> Tuple[Optional[str], List[Word]]:  # pragma: no cover - needs the model
    """Whisper on the CPU, through faster-whisper, with word timings."""
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise TranscribeError("Transcription isn't installed on this server (faster-whisper).") from exc
    model = WhisperModel(settings.TRANSCRIBE_MODEL, device="cpu", compute_type="int8")
    segments, info = model.transcribe(str(wav), word_timestamps=True, vad_filter=True)
    words: List[Word] = []
    duration = info.duration or 0
    for segment in segments:
        for word in segment.words or []:
            words.append({"word": word.word.strip(), "start": round(word.start, 2), "end": round(word.end, 2)})
        if duration:
            on_progress(min(99, int(segment.end / duration * 100)))
    return info.language, [word for word in words if word["word"]]


def get_engine() -> Engine:
    """The engine the settings ask for."""
    name = engine_name()
    if name == "faster-whisper":
        return faster_whisper_engine
    raise TranscribeError("Transcription is turned off on this server.")


def start_transcript(db: Session, cut: Cut) -> CutTranscript:
    """Queue (or queue again) a cut's transcript."""
    if not transcription_on():
        raise TranscribeError("Transcription is turned off on this server.")
    transcript = cut.transcript or CutTranscript(cut_id=cut.id)
    transcript.status = "queued"
    transcript.progress = 0
    transcript.error = None
    db.add(transcript)
    db.commit()
    db.refresh(transcript)
    enqueue_transcript(cut.id)
    return transcript


def transcribe_cut(cut_id: int, session_factory: Callable[[], Session], engine: Optional[Engine] = None) -> None:
    """Make one cut's transcript, recording progress and the result on it."""
    from app.services.cut_frames import FrameError, source_input
    db = session_factory()
    wav = Path(work_dir()) / f"audio-{uuid.uuid4().hex}.wav"
    try:
        cut = db.get(Cut, cut_id)
        transcript = cut.transcript if cut else None
        if transcript is None:
            return
        transcript.status = "running"
        transcript.progress = 0
        db.commit()

        def report(percent: int) -> None:
            transcript.progress = max(0, min(99, int(percent)))
            db.commit()

        try:
            run = engine or get_engine()
            subprocess.run(audio_command(source_input(cut), wav), check=True, capture_output=True, timeout=3600)
            language, words = run(wav, report)
            transcript.words = clean_words(words)
            transcript.language = language
            transcript.engine = f"{engine_name()}:{settings.TRANSCRIBE_MODEL}" if engine is None else "custom"
            transcript.status = "ready"
            transcript.progress = 100
        except (TranscribeError, FrameError) as error:
            transcript.status = "failed"
            transcript.error = str(error)
        except Exception:  # noqa: BLE001 - any failure is shown on the cut
            logger.exception("Transcribing cut %s failed", cut_id)
            transcript.status = "failed"
            transcript.error = "Couldn't transcribe this cut. Check it has sound, then try again."
        db.commit()
    finally:
        wav.unlink(missing_ok=True)
        db.close()


def clean_words(words: List[Word]) -> List[Word]:
    """Words in time order, each with text and a start no later than its end."""
    cleaned = []
    for word in words:
        text = str(word.get("word", "")).strip()
        if not text:
            continue
        start = float(word.get("start", 0))
        end = max(start, float(word.get("end", start)))
        cleaned.append({"word": text, "start": round(start, 2), "end": round(end, 2)})
    return sorted(cleaned, key=lambda word: word["start"])


# ---- Captions ----

@dataclass
class Cue:
    start: float
    end: float
    text: str


def caption_cues(words: List[Word]) -> List[Cue]:
    """Words grouped into caption cues, breaking at pauses, sentence ends, length and time."""
    cues: List[Cue] = []
    current: List[Word] = []

    def flush() -> None:
        if current:
            cues.append(Cue(current[0]["start"], current[-1]["end"], " ".join(w["word"] for w in current)))
            current.clear()

    for word in words:
        if current:
            text = " ".join(w["word"] for w in current) + " " + word["word"]
            too_long = len(text) > CUE_MAX_CHARS or word["end"] - current[0]["start"] > CUE_MAX_SECONDS
            paused = word["start"] - current[-1]["end"] >= CUE_PAUSE_SECONDS
            if too_long or paused:
                flush()
        current.append(word)
        if word["word"].endswith(SENTENCE_ENDS) and word["end"] - current[0]["start"] >= 1.5:
            flush()
    flush()
    return cues


def caption_time(seconds: float, separator: str) -> str:
    millis = int(round(max(0.0, seconds) * 1000))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    secs, millis = divmod(millis, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{separator}{millis:03d}"


def to_srt(words: List[Word]) -> str:
    blocks = [f"{index}\n{caption_time(cue.start, ',')} --> {caption_time(cue.end, ',')}\n{cue.text}\n"
              for index, cue in enumerate(caption_cues(words), start=1)]
    return "\n".join(blocks)


def to_vtt(words: List[Word]) -> str:
    blocks = [f"{caption_time(cue.start, '.')} --> {caption_time(cue.end, '.')}\n{cue.text}\n"
              for cue in caption_cues(words)]
    return "WEBVTT\n\n" + "\n".join(blocks)


# ---- Background thread ----

_executor: Optional[ThreadPoolExecutor] = None


def enqueue(cut_id: int) -> None:  # pragma: no cover - thread plumbing; tests call transcribe_cut
    """Transcribe on its own single worker, so a long transcript doesn't hold up new uploads."""
    global _executor
    from app.models import SessionLocal
    if _executor is None:
        _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cut-transcripts")
    _executor.submit(transcribe_cut, cut_id, SessionLocal)


def enqueue_transcript(cut_id: int) -> None:
    """Indirection so tests can run transcription inline."""
    enqueue(cut_id)


def resume_unfinished(db: Session) -> int:
    """Queue transcripts that were waiting or running when the app last stopped."""
    cut_ids = [cut_id for (cut_id,) in db.query(CutTranscript.cut_id).filter(
        CutTranscript.status.in_(("queued", "running")))]
    for cut_id in cut_ids:
        enqueue_transcript(cut_id)
    return len(cut_ids)
