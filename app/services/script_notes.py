"""
Notes in the script (issue #27): the `//` lines under a `// Notes` line, as
the Notes panel writes them (app/static/js/script_props.js), at the end of
the script. Read here so the edit companion can list them with the project's
notes, and kept out of the shots by the parser.
"""
import re
from typing import List, Optional, Tuple

NOTES_HEADING = re.compile(r"^\s*//\s*notes\s*$", re.I)


def notes_block(lines: List[str]) -> Optional[Tuple[int, int]]:
    """(start, end) lines of the notes block, end past its last `//` line; None without one."""
    start = next((index for index, line in enumerate(lines) if NOTES_HEADING.match(line)), None)
    if start is None:
        return None
    end = start + 1
    while end < len(lines) and lines[end].strip().startswith("//"):
        end += 1
    return start, end


def without_notes(lines: List[str]) -> List[str]:
    """The lines with the notes block's blanked, so no shot takes a note, a time or a duration from them."""
    block = notes_block(lines)
    if block is None:
        return lines
    return [("" if block[0] <= index < block[1] else line) for index, line in enumerate(lines)]


def notes_at_end(markdown: Optional[str]) -> str:
    """
    The script with its notes block moved to the end, as the Notes panel now
    writes it (script_props.js withNotesAtEnd); unchanged when already last.
    """
    text = markdown or ""
    lines = text.split("\n")
    block = notes_block(lines)
    if block is None or not any(line.strip() for line in lines[block[1]:]):
        return text
    start, end = block
    notes = lines[start:end]
    if end < len(lines) and not lines[end].strip():
        end += 1
    rest = lines[:start] + lines[end:]
    return "\n".join(rest).rstrip() + "\n\n" + "\n".join(notes) + "\n"


def script_notes(markdown: Optional[str]) -> str:
    """The notes block's text, one line for each `//` line; '' when there is none."""
    lines = (markdown or "").replace("\r\n", "\n").split("\n")
    block = notes_block(lines)
    if block is None:
        return ""
    notes = [re.sub(r"^// ?", "", line.strip()).rstrip() for line in lines[block[0] + 1:block[1]]]
    return "\n".join(notes).strip("\n")
