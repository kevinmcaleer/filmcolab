"""
Turn an uploaded cut into something a browser can play (issue #236).

The app runs one uvicorn worker, so ffmpeg must never run inside a request.
``enqueue`` hands the cut to a single background thread, which reads the
file's frame rate, length and start timecode with ffprobe, then makes:

- an H.264/AAC MP4 proxy at the source frame rate (so frame stepping lands on
  the same frames as the original), no taller than 1080 lines, with the index
  at the front so playback starts before the download ends;
- a poster frame (JPEG);
- a filmstrip: one row of small frames, evenly spaced, for scrub bar hovers.

Progress (0–100) is written to the cut as the proxy is encoded.
"""
import json
import logging
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Callable, Optional

from sqlalchemy.orm import Session

from app.models import Cut, CutStatus
from app.services.media_storage import get_storage, work_dir
from config.settings import settings

logger = logging.getLogger(__name__)

PROXY_MAX_HEIGHT = 1080
FILMSTRIP_MAX_FRAMES = 100
FILMSTRIP_FRAME_WIDTH = 160
POSTER_WIDTH = 1280


@dataclass
class ProbeResult:
    """What ffprobe tells us about a video file."""
    fps: Fraction
    duration: float
    frame_count: int
    width: int
    height: int
    start_timecode: str


def parse_probe(data: dict) -> ProbeResult:
    """Pick the facts we need out of ``ffprobe -print_format json`` output."""
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if video is None:
        raise ValueError("This file has no video track.")

    fps = frame_rate(video.get("avg_frame_rate")) or frame_rate(video.get("r_frame_rate"))
    if not fps:
        raise ValueError("Couldn't read the frame rate.")

    duration = float(video.get("duration") or data.get("format", {}).get("duration") or 0)
    frame_count = int(video.get("nb_frames") or 0) or round(duration * fps)
    return ProbeResult(
        fps=fps,
        duration=duration,
        frame_count=frame_count,
        width=int(video.get("width") or 0),
        height=int(video.get("height") or 0),
        start_timecode=find_timecode(data),
    )


def frame_rate(value: Optional[str]) -> Optional[Fraction]:
    """A frame rate such as "30000/1001", or None for missing or "0/0"."""
    try:
        rate = Fraction(value or "0")
    except (ValueError, ZeroDivisionError):
        return None
    return rate if rate > 0 else None


def find_timecode(data: dict) -> str:
    """The file's start timecode from any stream or the container; 00:00:00:00 if none."""
    for source in [*data.get("streams", []), data.get("format", {})]:
        timecode = (source.get("tags") or {}).get("timecode")
        if timecode:
            return timecode
    return "00:00:00:00"


def probe(path: Path) -> ProbeResult:
    """Run ffprobe on a file."""
    output = subprocess.run(
        [settings.FFPROBE_PATH, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, check=True, text=True,
    ).stdout
    return parse_probe(json.loads(output))


def proxy_command(source: Path, target: Path, fps: Fraction) -> list:
    """ffmpeg arguments for the web proxy, with progress written to stdout."""
    return [
        settings.FFMPEG_PATH, "-y", "-nostats", "-progress", "pipe:1",
        "-i", str(source),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", f"scale=-2:'min({PROXY_MAX_HEIGHT},ih)'",
        "-r", f"{fps.numerator}/{fps.denominator}",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        str(target),
    ]


def poster_command(source: Path, target: Path, at_seconds: float) -> list:
    return [
        settings.FFMPEG_PATH, "-y", "-v", "error", "-ss", f"{at_seconds:.3f}", "-i", str(source),
        "-frames:v", "1", "-vf", f"scale='min({POSTER_WIDTH},iw)':-2", "-q:v", "3", str(target),
    ]


def filmstrip_plan(duration: float) -> tuple:
    """How many filmstrip frames to make, and the seconds between them."""
    frames = max(1, min(FILMSTRIP_MAX_FRAMES, math.ceil(duration)))
    return frames, (duration / frames if duration > 0 else 1.0)


def filmstrip_command(source: Path, target: Path, frames: int, interval: float) -> list:
    return [
        settings.FFMPEG_PATH, "-y", "-v", "error", "-i", str(source),
        "-vf", f"fps=1/{interval:.6f},scale={FILMSTRIP_FRAME_WIDTH}:-2,tile={frames}x1",
        "-frames:v", "1", "-q:v", "5", str(target),
    ]


def progress_percent(line: str, duration: float) -> Optional[int]:
    """Percent done from one ``-progress`` line such as ``out_time_us=1500000``."""
    key, _, value = line.strip().partition("=")
    if key not in ("out_time_us", "out_time_ms") or duration <= 0:
        return None
    try:
        seconds = int(value) / 1_000_000  # ffmpeg reports both in microseconds
    except ValueError:
        return None
    return max(0, min(99, int(seconds / duration * 100)))


def run_with_progress(command: list, duration: float, report: Callable[[int], None]) -> None:
    """Run ffmpeg, calling ``report`` when the percentage changes."""
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    last = -1
    for line in process.stdout:
        percent = progress_percent(line, duration)
        if percent is not None and percent != last:
            last = percent
            report(percent)
    stderr = process.stderr.read()
    if process.wait() != 0:
        raise RuntimeError(stderr.strip().splitlines()[-1] if stderr.strip() else "ffmpeg failed")


def upload_path(cut_id: int) -> Path:
    """Where the chunks of a cut's upload are joined."""
    return work_dir() / f"cut-{cut_id}.upload"


def process_cut(cut_id: int, session_factory: Callable[[], Session]) -> None:
    """Probe and transcode one uploaded cut, recording the result on it."""
    db = session_factory()
    try:
        cut = db.get(Cut, cut_id)
        if cut is None:
            return
        try:
            make_media(cut, db)
            cut.status = CutStatus.READY
            cut.progress = 100
            cut.error = None
        except Exception as error:  # noqa: BLE001 - any failure is shown on the cut
            logger.exception("Processing cut %s failed", cut_id)
            cut.status = CutStatus.FAILED
            cut.error = friendly_error(error)
        db.commit()
    finally:
        db.close()


def friendly_error(error: Exception) -> str:
    if isinstance(error, ValueError):
        return str(error)
    return "Couldn't make a playable copy of this video. Check it plays on your computer and upload it again."


def make_media(cut: Cut, db: Session) -> None:
    """Make the proxy, poster and filmstrip for a cut and store them."""
    source = upload_path(cut.id)
    info = probe(source)
    cut.fps_num, cut.fps_den = info.fps.numerator, info.fps.denominator
    cut.duration_seconds = info.duration
    cut.frame_count = info.frame_count
    cut.width, cut.height = info.width, info.height
    cut.start_timecode = info.start_timecode
    db.commit()

    folder = work_dir()
    proxy = folder / f"cut-{cut.id}-proxy.mp4"
    poster = folder / f"cut-{cut.id}-poster.jpg"
    filmstrip = folder / f"cut-{cut.id}-filmstrip.jpg"

    def report(percent: int) -> None:
        cut.progress = percent
        db.commit()

    run_with_progress(proxy_command(source, proxy, info.fps), info.duration, report)
    subprocess.run(poster_command(source, poster, info.duration * 0.1), check=True, capture_output=True)
    frames, interval = filmstrip_plan(info.duration)
    subprocess.run(filmstrip_command(source, filmstrip, frames, interval), check=True, capture_output=True)

    prefix = f"projects/{cut.storyboard_id}/cuts/{cut.id}"
    storage = get_storage()
    suffix = Path(cut.original_filename).suffix.lower() or ".mov"
    storage.put(f"{prefix}/source{suffix}", source, cut.content_type or "video/quicktime")
    storage.put(f"{prefix}/proxy.mp4", proxy, "video/mp4")
    storage.put(f"{prefix}/poster.jpg", poster, "image/jpeg")
    storage.put(f"{prefix}/filmstrip.jpg", filmstrip, "image/jpeg")
    cut.source_key = f"{prefix}/source{suffix}"
    cut.proxy_key = f"{prefix}/proxy.mp4"
    cut.poster_key = f"{prefix}/poster.jpg"
    cut.filmstrip_key = f"{prefix}/filmstrip.jpg"
    cut.filmstrip_frames, cut.filmstrip_interval = frames, interval


_executor: Optional[ThreadPoolExecutor] = None


def enqueue(cut_id: int) -> None:  # pragma: no cover - thread plumbing; tests call process_cut
    """Process a cut on the single background worker."""
    global _executor
    from app.models import SessionLocal
    if _executor is None:
        _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cut-processing")
    _executor.submit(process_cut, cut_id, SessionLocal)


def resume_unfinished(db: Session) -> int:
    """Queue cuts that were mid-processing when the app last stopped."""
    cut_ids = [cut_id for (cut_id,) in db.query(Cut.id).filter(Cut.status == CutStatus.PROCESSING)]
    for cut_id in cut_ids:
        enqueue_cut(cut_id)
    return len(cut_ids)


def enqueue_cut(cut_id: int) -> None:
    """Indirection so tests can run processing inline."""
    enqueue(cut_id)
