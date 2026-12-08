"""
Release notes for the "What's new" card: one Markdown file per merged change in
app/whatsnew/notes, named YYYY-MM-DD-short-name.md, with the feature name as its
"# heading" and a sentence or two (or a short "- " list) below. See
docs/whats_new.rst for the rules.
"""
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

NOTES_DIR = Path(__file__).resolve().parent.parent / "whatsnew" / "notes"
NAME_PATTERN = re.compile(r"^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$")
HEADING = re.compile(r"^#\s+(.+?)\s*\n([\s\S]*)$")
INLINE = re.compile(r"\*\*(.+?)\*\*|`([^`]+)`")
MONTHS = [
    "January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December",
]


@dataclass(frozen=True)
class ReleaseNote:
    id: str
    date: str
    title: str
    body: str


def parse_note(note_id: str, text: str) -> ReleaseNote | None:
    """Reads one note file, or returns None when it doesn't follow the format."""
    name = NAME_PATTERN.match(note_id)
    content = HEADING.match(text.replace("\r\n", "\n").lstrip() + "\n")
    if not name or not content:
        return None
    return ReleaseNote(note_id, name.group(1), content.group(1), content.group(2).strip())


def load_notes(notes_dir: Path = NOTES_DIR) -> list[ReleaseNote]:
    """Every well-formed note in the folder, newest first."""
    notes = (parse_note(path.stem, path.read_text(encoding="utf-8")) for path in notes_dir.glob("*.md"))
    return sorted((n for n in notes if n), key=lambda n: n.id, reverse=True)


def spans(text: str) -> list[dict]:
    """Splits a line into plain text, **bold** and `code` pieces."""
    out, at = [], 0
    for match in INLINE.finditer(text):
        if match.start() > at:
            out.append({"kind": "text", "text": text[at:match.start()]})
        bold, code = match.groups()
        out.append({"kind": "strong", "text": bold} if bold is not None else {"kind": "code", "text": code})
        at = match.end()
    if at < len(text):
        out.append({"kind": "text", "text": text[at:]})
    return out


def blocks(body: str) -> list[dict]:
    """Splits a note body into paragraphs and lists; lines that run on join with a space."""
    out = []
    for chunk in re.split(r"\n\s*\n", body):
        lines = [line.strip() for line in chunk.split("\n") if line.strip()]
        if not lines:
            continue
        if lines[0].startswith("- "):
            out.append({"kind": "ul", "items": [spans(item) for item in _list_items(lines)]})
        else:
            out.append({"kind": "p", "spans": spans(" ".join(lines))})
    return out


def _list_items(lines: list[str]) -> list[str]:
    items: list[str] = []
    for line in lines:
        if line.startswith("- "):
            items.append(line[2:].strip())
        elif items:
            items[-1] += " " + line
    return items


def day_label(date: str) -> str:
    """'8 December 2026', the same in every locale and time zone."""
    year, month, day = (int(part) for part in date.split("-"))
    return f"{day} {MONTHS[month - 1]} {year}"


def note_payload(note: ReleaseNote) -> dict:
    """One note as the What's new card and dialog read it."""
    return {
        "id": note.id,
        "date": note.date,
        "day": day_label(note.date),
        "title": note.title,
        "blocks": blocks(note.body),
    }


@lru_cache(maxsize=1)
def release_notes_payload() -> list[dict]:
    """Every note, newest first. The notes ship in the image, so one read per process is enough."""
    return [note_payload(note) for note in load_notes()]
