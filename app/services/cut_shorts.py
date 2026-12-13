"""
Shorts on a cut (issue #442).

A Short is a named range of the cut's frames. Each one is listed with its in
and out timecodes on the cut's own clock (its start timecode and frame
rate), its length, what is said in it when the cut has a transcript (#440),
and a warning when it runs over the Shorts limit. The list downloads as CSV,
and the ranges go to Final Cut Pro with the cut's notes as markers.
"""
import csv
import io
from typing import Dict, List, Optional

from app.services.fcpxml_markers import nominal_fps, timecode_frames

# Warn over this many seconds (the #415 setting, once it is built)
SHORT_LIMIT_SECONDS = 60
# A new Short starts this long, from the playhead
DEFAULT_SHORT_SECONDS = 30
TITLE_LIMIT = 120


def frames_to_timecode(frames: int, fps_num: int, fps_den: int, drop_frame: bool = False) -> str:
    """A frame count as HH:MM:SS:FF (HH:MM:SS;FF when drop frame)."""
    base = nominal_fps(fps_num, fps_den)
    frames = max(0, int(frames))
    if drop_frame:
        drop = round(base * 0.066666)
        per_ten = base * 600 - drop * 9
        tens, rest = divmod(frames, per_ten)
        extra = drop * 9 * tens
        if rest > drop:
            extra += drop * ((rest - drop) // (base * 60 - drop))
        frames += extra
    hours, rest = divmod(frames, base * 3600)
    minutes, rest = divmod(rest, base * 60)
    seconds, frame = divmod(rest, base)
    separator = ";" if drop_frame else ":"
    return f"{hours % 24:02d}:{minutes:02d}:{seconds:02d}{separator}{frame:02d}"


def cut_fps(cut) -> tuple:
    return cut.fps_num or 25, cut.fps_den or 1


def cut_timecode(cut, frame: int) -> str:
    """A frame of the cut on the cut's own clock."""
    fps_num, fps_den = cut_fps(cut)
    drop = ";" in (cut.start_timecode or "")
    start = timecode_frames(cut.start_timecode, fps_num, fps_den)
    return frames_to_timecode(start + frame, fps_num, fps_den, drop)


def frame_seconds(cut, frame: int) -> float:
    fps_num, fps_den = cut_fps(cut)
    return frame * fps_den / fps_num


def last_frame(cut) -> int:
    return max(0, (cut.frame_count or 1) - 1)


def clamp_range(cut, start: int, end: int) -> tuple:
    """A range inside the cut, start first."""
    top = last_frame(cut)
    start, end = sorted((min(max(0, start), top), min(max(0, end), top)))
    return start, end


def said_between(words: Optional[List[Dict]], start: float, end: float) -> str:
    """The words said from `start` to `end` seconds."""
    return " ".join(str(word.get("word", "")).strip() for word in words or []
                    if start <= float(word.get("start", 0)) < end).strip()


def short_row(cut, short, words: Optional[List[Dict]] = None) -> Dict:
    """One Short as listed: frames, timecodes, length, text and the length warning."""
    start_seconds = frame_seconds(cut, short.start_frame)
    end_seconds = frame_seconds(cut, short.end_frame + 1)
    length = round(end_seconds - start_seconds, 2)
    return {
        "id": short.id,
        "title": short.title,
        "start_frame": short.start_frame,
        "end_frame": short.end_frame,
        "in_timecode": cut_timecode(cut, short.start_frame),
        "out_timecode": cut_timecode(cut, short.end_frame + 1),
        "seconds": length,
        "too_long": length > SHORT_LIMIT_SECONDS,
        "text": said_between(words, start_seconds, end_seconds),
    }


def transcript_words(cut) -> Optional[List[Dict]]:
    transcript = getattr(cut, "transcript", None)
    if transcript is None or transcript.status != "ready":
        return None
    return transcript.words or []


def shorts_list(cut) -> List[Dict]:
    words = transcript_words(cut)
    return [short_row(cut, short, words) for short in sorted(cut.shorts, key=lambda s: (s.start_frame, s.id))]


def shorts_csv(rows: List[Dict]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Short", "In", "Out", "Seconds", "Over limit", "Text"])
    for row in rows:
        writer.writerow([row["title"], row["in_timecode"], row["out_timecode"], f"{row['seconds']:g}",
                         "Yes" if row["too_long"] else "", row["text"]])
    return out.getvalue()

