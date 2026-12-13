"""
Notes in the script (issue #27): the `//` lines under a `// Notes` line, as
the Notes panel writes them (app/static/js/script_props.js). Read here so the
edit companion can list them with the project's notes.
"""
import re
from typing import Optional

NOTES_HEADING = re.compile(r"^\s*//\s*notes\s*$", re.I)


def script_notes(markdown: Optional[str]) -> str:
    """The notes block's text, one line for each `//` line; '' when there is none."""
    lines = (markdown or "").replace("\r\n", "\n").split("\n")
    start = next((index for index, line in enumerate(lines) if NOTES_HEADING.match(line)), None)
    if start is None:
        return ""
    notes = []
    for line in lines[start + 1:]:
        if not line.strip().startswith("//"):
            break
        notes.append(re.sub(r"^// ?", "", line.strip()).rstrip())
    return "\n".join(notes).strip("\n")
