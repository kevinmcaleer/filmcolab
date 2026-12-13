"""
A cut's notes as Final Cut Pro markers (epic #252).

``cut_markers_fcpxml(cut, notes, chapters)`` builds an FCPXML 1.10 file with
one project holding the cut as a clip, with:

- each open note as a to-do marker (red in Final Cut), each done note as a
  completed to-do (green) and each won't do note as a plain marker (blue),
  across the note's frames when it covers a range;
- each scene chapter (#250) as a chapter marker (orange);
- each Short (#442) as a plain marker across its range, named "Short: ...".

The clip points at the cut's original file name; Final Cut asks to relink it
to the editor's copy on import, and the markers line up because they are
placed by the cut's own frame rate and start timecode. Anything else that
sends notes to Final Cut (the companion's playhead comments in #211, the
workflow extension in #149) should reuse ``note_marker`` here.
"""
import re
import xml.etree.ElementTree as ET
from typing import Iterable, List, Optional
from urllib.parse import quote
from xml.dom import minidom

FCPXML_VERSION = "1.10"
TYPE_LABELS = {
    "general": "General", "blur": "Blur", "cut": "Cut", "audio": "Audio", "colour": "Colour", "text": "Text",
}
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def clean(text: str) -> str:
    """Text safe for an XML attribute."""
    return _CONTROL.sub("", text or "")


def nominal_fps(fps_num: int, fps_den: int) -> int:
    return round(fps_num / fps_den)


def timecode_frames(timecode: Optional[str], fps_num: int, fps_den: int) -> int:
    """'01:00:00:00' (or drop-frame '01:00:00;00') as a frame count."""
    parts = re.split(r"[:;.]", timecode or "00:00:00:00")
    if len(parts) != 4 or not all(p.isdigit() for p in parts):
        return 0
    h, m, s, f = (int(p) for p in parts)
    base = nominal_fps(fps_num, fps_den)
    frames = ((h * 60 + m) * 60 + s) * base + f
    if ";" in (timecode or ""):
        minutes = h * 60 + m
        drop = round(base * 0.066666)
        frames -= drop * (minutes - minutes // 10)
    return frames


def rational(frames: int, fps_num: int, fps_den: int) -> str:
    """A frame count as FCPXML time: '1001/30000s' style, or '0s'."""
    if frames == 0:
        return "0s"
    return f"{frames * fps_den}/{fps_num}s"


def note_marker(note, clip_start: int, fps_num: int, fps_den: int, last_frame: int):
    """
    (tag, attributes) for one note thread: a to-do while open, a completed
    to-do once done, a plain marker for won't do.
    """
    start = min(max(0, note.start_frame), last_frame)
    end = note.end_frame if note.end_frame is not None else start
    end = min(max(start, end), last_frame)
    status = note.status
    type_label = TYPE_LABELS.get(getattr(note.note_type, "value", note.note_type), "General")
    value = f"{type_label}: {note.content}"
    if status == "wont_do":
        value = f"Won't do. {value}"
    lines = [f"{note.author_name}: {note.content}"]
    lines += [f"{reply.author_name}: {reply.content}" for reply in getattr(note, "replies", []) or []]
    attributes = {
        "start": rational(clip_start + start, fps_num, fps_den),
        "duration": rational(end - start + 1, fps_num, fps_den),
        "value": clean(value)[:250],
        "note": clean("\n".join(lines)),
    }
    if status == "open":
        attributes["completed"] = "0"
    elif status == "done":
        attributes["completed"] = "1"
    return "marker", attributes


def chapter_marker(chapter, clip_start: int, fps_num: int, fps_den: int):
    return "chapter-marker", {
        "start": rational(clip_start + chapter.start_frame, fps_num, fps_den),
        "duration": rational(1, fps_num, fps_den),
        "value": clean(chapter.title),
        "posterOffset": "0s",
    }


def short_marker(short, clip_start: int, fps_num: int, fps_den: int, last_frame: int):
    start = min(max(0, short.start_frame), last_frame)
    end = min(max(start, short.end_frame), last_frame)
    return "marker", {
        "start": rational(clip_start + start, fps_num, fps_den),
        "duration": rational(end - start + 1, fps_num, fps_den),
        "value": clean(f"Short: {short.title}")[:250],
    }


def cut_markers_fcpxml(cut, notes: Iterable, chapters: Iterable = (), shorts: Iterable = ()) -> str:
    """The FCPXML text for a cut with its notes, scene chapters and Shorts as markers."""
    fps_num, fps_den = cut.fps_num or 25, cut.fps_den or 1
    frames = max(1, cut.frame_count or round((cut.duration_seconds or 1) * fps_num / fps_den))
    last_frame = frames - 1
    drop_frame = ";" in (cut.start_timecode or "")
    clip_start = timecode_frames(cut.start_timecode, fps_num, fps_den)
    duration = rational(frames, fps_num, fps_den)
    start = rational(clip_start, fps_num, fps_den)

    fcpxml = ET.Element("fcpxml", version=FCPXML_VERSION)
    resources = ET.SubElement(fcpxml, "resources")
    format_attributes = {"id": "r1", "frameDuration": rational(1, fps_num, fps_den)}
    if cut.width and cut.height:
        format_attributes.update(width=str(cut.width), height=str(cut.height))
    ET.SubElement(resources, "format", **format_attributes)
    asset = ET.SubElement(
        resources, "asset", id="r2", name=clean(cut.title), start=start, duration=duration,
        hasVideo="1", hasAudio="1", format="r1",
    )
    ET.SubElement(asset, "media-rep", kind="original-media", src=f"file:///{quote(cut.original_filename or 'cut.mov')}")

    library = ET.SubElement(fcpxml, "library")
    event = ET.SubElement(library, "event", name="FilmColab notes")
    project = ET.SubElement(event, "project", name=clean(f"{cut.title} notes"))
    sequence = ET.SubElement(
        project, "sequence", format="r1", duration=duration, tcStart=start,
        tcFormat="DF" if drop_frame else "NDF",
    )
    spine = ET.SubElement(sequence, "spine")
    clip = ET.SubElement(
        spine, "asset-clip", ref="r2", name=clean(cut.title), offset=start, start=start,
        duration=duration, format="r1", tcFormat="DF" if drop_frame else "NDF",
    )
    # Final Cut wants markers in time order
    markers: List[tuple] = [note_marker(n, clip_start, fps_num, fps_den, last_frame) for n in notes]
    markers += [chapter_marker(c, clip_start, fps_num, fps_den) for c in chapters]
    markers += [short_marker(s, clip_start, fps_num, fps_den, last_frame) for s in shorts]
    markers.sort(key=lambda m: _time_value(m[1]["start"]))
    for tag, attributes in markers:
        ET.SubElement(clip, tag, **attributes)

    rough = ET.tostring(fcpxml, encoding="unicode")
    pretty = minidom.parseString(rough).toprettyxml(indent="  ")
    body = "\n".join(pretty.split("\n")[1:])
    return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n\n' + body


def _time_value(text: str) -> float:
    if text == "0s":
        return 0.0
    numerator, denominator = text[:-1].split("/")
    return int(numerator) / int(denominator)
