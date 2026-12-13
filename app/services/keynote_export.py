"""
The project's slides as a Keynote file (epic #451, issue #448).

pykeynote writes .key files itself, so no Mac or Keynote is needed. Pictures
come only from the project: a shot's own picture (`shot:<card id>`, or the
link a shot's picture has) and FilmColab's static files. Any other picture is
left out and reported by slide, rather than failing the whole deck.
"""
import os
import re
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, List, Optional, Tuple

from pykeynote import from_markdown
from pykeynote.markdown import parse_markdown

from app.services.slide_styles import apply_slide_style

ASPECTS = ("16:9", "4:3")
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
KEYNOTE_MEDIA_TYPE = "application/x-iwork-keynote-sffkey"

IMAGE_LINE = re.compile(r'^(\s*!\[[^\]]*\]\(\s*)(\S+?)((?:\s+"[^"]*")?\s*\)\s*)$')
SHOT_REF = re.compile(r"^shot:(\d+)$")
PICTURE_LINK = re.compile(r"^/api/pictures/(pictures/\d+/[^?#]+)")


@dataclass
class MissingPicture:
    slide: int  # counted from 1
    src: str
    reason: str


@dataclass
class KeynoteDeck:
    data: bytes
    slides: int
    missing: List[MissingPicture] = field(default_factory=list)


class SlidesError(ValueError):
    """The slide markdown can't be made into a deck; the message says why."""


# A picture's bytes and file ending, or (None, reason) when it can't be had
PictureSource = Callable[[str], Tuple[Optional[bytes], str]]


def static_picture(src: str) -> Tuple[Optional[bytes], str]:
    """A file under /static/, never outside it."""
    path = (STATIC_DIR / src[len("/static/"):]).resolve()
    if STATIC_DIR not in path.parents or not path.is_file():
        return None, "isn't one of FilmColab's files"
    return path.read_bytes(), path.suffix.lower()


def project_pictures(storyboard_id: int, shot_picture_key: Callable[[int], Optional[str]],
                     read_picture: Callable[[str], Optional[bytes]]) -> PictureSource:
    """Where a project's slides get their pictures: its shots' pictures, and /static/ files."""
    def source(src: str) -> Tuple[Optional[bytes], str]:
        shot = SHOT_REF.match(src)
        if shot:
            key = shot_picture_key(int(shot.group(1)))
            if not key:
                return None, "that shot has no picture of its own"
            return _read(read_picture, key)
        link = PICTURE_LINK.match(src)
        if link:
            key = link.group(1)
            if not key.startswith(f"pictures/{storyboard_id}/"):
                return None, "isn't a picture from this project"
            return _read(read_picture, key)
        if src.startswith("/static/") and ".." not in src:
            return static_picture(src)
        return None, "isn't a picture from this project, so it can't be put in"
    return source


def _read(read_picture, key: str) -> Tuple[Optional[bytes], str]:
    data = read_picture(key)
    if data is None:
        return None, "the picture has gone"
    return data, os.path.splitext(key)[1].lower() or ".jpg"


def gather_pictures(markdown: str, source: PictureSource, folder: Path) -> Tuple[str, List[MissingPicture]]:
    """
    The markdown with each picture saved in `folder` and linked from there, and
    the pictures that couldn't be found, by slide. Lines in notes and code are left alone.
    """
    out, missing = [], []
    slide, has_text, in_fence, in_notes, count = 1, False, False, False, 0
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        if stripped == "---" and not in_fence:
            slide += has_text
            has_text = in_notes = False
            out.append(line)
            continue
        has_text = has_text or bool(stripped)
        in_notes = in_notes or stripped == "???"
        image = None if in_fence or in_notes else IMAGE_LINE.match(line)
        if image is None:
            out.append(line)
            continue
        data, detail = source(image.group(2))
        if data is None:
            missing.append(MissingPicture(slide, image.group(2), detail))
            continue
        count += 1
        name = f"picture-{count}{detail}"
        (folder / name).write_bytes(data)
        out.append(f"{image.group(1)}{name}{image.group(3)}")
    return "\n".join(out), missing


def build_keynote(markdown: str, source: PictureSource, aspect: str = "16:9",
                  style: Optional[dict] = None) -> KeynoteDeck:
    """
    Make the .key file, with a slide style's transition and builds where the
    slides don't set their own (issue #447). Slow for a big deck: call it off the event loop.
    """
    if aspect not in ASPECTS:
        raise SlidesError(f"Choose 16:9 or 4:3, not {aspect}.")
    with tempfile.TemporaryDirectory(prefix="slides-") as tmp:
        folder = Path(tmp)
        text, missing = gather_pictures(markdown, source, folder)
        try:
            deck = from_markdown(text, aspect=aspect, base_dir=tmp)
            if style:
                apply_slide_style(deck, parse_markdown(text), style)
        except (ValueError, KeyError) as error:
            raise SlidesError(f"Couldn't make the slides: {error}") from error
        if len(deck) == 0:
            raise SlidesError("There are no slides yet. Write one first.")
        path = folder / "slides.key"
        deck.save(path)
        return KeynoteDeck(data=path.read_bytes(), slides=len(deck), missing=missing)


def deck_filename(title: str, ending: str) -> str:
    """A file name from the project's title: letters, digits, spaces, - and _."""
    name = "".join(c for c in (title or "") if c.isalnum() or c in " _-").strip() or "Slides"
    return f"{name}{ending}"
