"""
Quick notes (issue #456). A note is jotted in two taps from any page of a
project, for the Build log or the Script notes: it is added to that document
as a line, and kept as a note to deal with. It can then go into the script as
a to-do marker (`[TODO ...]`, issue #403) in a chosen section, or as a
production note (`// Note: ...`, issue #209) on a chosen shot, or be ticked
as dealt with. Script notes not yet placed are counted on the Script stage.
"""
from datetime import datetime, timezone
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import QuickNote, Storyboard
from app.services import document_kinds as kinds
from app.services.project_documents import create_document, document_of_kind, save_document

TARGETS = ("build_log", "script_notes")
KEPT_CLOSED = 20


class PlaceError(ValueError):
    """The place picked is no longer in the script."""


def note_dict(note: QuickNote) -> dict:
    return {"id": note.id, "text": note.text, "target": note.target, "target_label": kinds.label(note.target),
            "status": note.status, "placed_as": note.placed_as, "placed_at": note.placed_at,
            "written_by": note.written_by, "created_at": note.created_at,
            "closed_by": note.closed_by, "closed_at": note.closed_at}


def notes_of(db: Session, storyboard_id: int) -> List[QuickNote]:
    """Open notes, newest first, then the last few dealt with."""
    query = db.query(QuickNote).filter(QuickNote.storyboard_id == storyboard_id)
    open_notes = query.filter(QuickNote.status == "open").order_by(QuickNote.id.desc()).all()
    closed = query.filter(QuickNote.status != "open").order_by(QuickNote.closed_at.desc(), QuickNote.id.desc()) \
        .limit(KEPT_CLOSED).all()
    return open_notes + closed


def open_script_notes(db: Session, storyboard_id: int) -> int:
    return db.query(QuickNote).filter(QuickNote.storyboard_id == storyboard_id, QuickNote.status == "open",
                                      QuickNote.target == "script_notes").count()


def _one_line(text: str) -> str:
    return " ".join((text or "").split())


def add_note(db: Session, storyboard: Storyboard, text: str, target: str, writer: str, source: str,
             user_id: Optional[int], client_key: Optional[str] = None) -> Tuple[QuickNote, bool]:
    """
    Keep the note and add it to its document as a line (the document is
    made when there is none). A note sent again with the same client key is
    not added twice. Returns the note and whether it is new. Commits.
    """
    if client_key:
        known = db.query(QuickNote).filter(QuickNote.storyboard_id == storyboard.id,
                                           QuickNote.client_key == client_key).first()
        if known:
            return known, False
    line = _one_line(text)
    note = QuickNote(storyboard_id=storyboard.id, text=line, target=target, status="open",
                     client_key=client_key or None, written_by=writer, created_at=datetime.now(timezone.utc))
    db.add(note)
    document = document_of_kind(db, storyboard.id, target)
    if document is None:
        create_document(db, storyboard, target, None, f"- {line}\n", writer, source, user_id)
    else:
        markdown = (document.markdown or "").rstrip("\n")
        save_document(db, document, f"{markdown}\n- {line}\n" if markdown else f"- {line}\n", writer, source, user_id)
    db.commit()
    db.refresh(note)
    return note, True


def close_note(db: Session, note: QuickNote, status: str, writer: str) -> None:
    """Tick a note as dealt with, or open it again. Commits."""
    note.status = status
    if status == "open":
        note.closed_by = note.closed_at = None
        note.placed_as = note.placed_at = None
    else:
        note.closed_by = writer
        note.closed_at = datetime.now(timezone.utc)
    db.commit()


# ---- places in the script ----

def _is_heading(line: str) -> bool:
    return line.strip().startswith("#")


def _is_shot(line: str) -> bool:
    stripped = line.strip()
    return stripped.startswith("!") and len(stripped) > 1


def places(markdown: Optional[str]) -> dict:
    """The script's sections (headings) and shots, each with its line number and text, in order."""
    sections, shots = [], []
    heading = None
    for number, line in enumerate((markdown or "").split("\n")):
        stripped = line.strip()
        if _is_heading(line):
            heading = stripped.lstrip("#").strip()
            sections.append({"line": number, "text": stripped, "label": heading or stripped})
        elif _is_shot(line):
            label = stripped.lstrip("!").strip()
            shots.append({"line": number, "text": stripped,
                          "label": f"{heading}: {label}" if heading else label})
    return {"sections": sections, "shots": shots}


def _find(lines: List[str], line: int, text: str, test) -> int:
    """The line picked, or the first line with its text if the script moved since; PlaceError if gone."""
    if 0 <= line < len(lines) and lines[line].strip() == text.strip() and test(lines[line]):
        return line
    for number, candidate in enumerate(lines):
        if candidate.strip() == text.strip() and test(candidate):
            return number
    raise PlaceError("That place is no longer in the script. Pick it again.")


def _end_of_shot(lines: List[str], shot: int) -> int:
    """Where a line goes at the end of a shot's text: after its last non-blank line."""
    end = shot + 1
    while end < len(lines) and not (_is_shot(lines[end]) or _is_heading(lines[end]) or lines[end].strip() == "---"):
        end += 1
    while end > shot + 1 and not lines[end - 1].strip():
        end -= 1
    return end


def insert_note(markdown: str, note_text: str, placed_as: str, line: int, text: str) -> str:
    """
    The script with the note added: a `[TODO ...]` line at the end of the
    first shot of a section (just under the heading when it has none yet), or
    a `// Note: ...` line at the end of a shot.
    """
    lines = (markdown or "").split("\n")
    note_text = _one_line(note_text).replace("[", "(").replace("]", ")")
    if placed_as == "shot":
        shot = _find(lines, line, text, _is_shot)
        at = _end_of_shot(lines, shot)
        lines.insert(at, f"// Note: {note_text}")
        return "\n".join(lines)
    heading = _find(lines, line, text, _is_heading)
    shot = next((n for n in range(heading + 1, len(lines)) if _is_shot(lines[n]) or _is_heading(lines[n])), None)
    if shot is not None and _is_shot(lines[shot]):
        lines.insert(_end_of_shot(lines, shot), f"[TODO {note_text}]")
    else:
        lines.insert(heading + 1, f"[TODO {note_text}]")
    return "\n".join(lines)
