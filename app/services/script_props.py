"""
Props a shot needs, read from `// Prop:` lines in its script (issue #360).

    ! CLOSE ON
    // Prop: crowbar
    // Props: torch, walkie-talkie x2

The line sits inside the shot like `// Part:` and `// B-roll:` do, so props
travel with the script: versions, undo, export and import all carry them.
static/js/script_props.js is the same rules for the page;
tests/fixtures/script_props.json holds the cases both are tested against.
"""
import re
from dataclasses import dataclass
from typing import List

from app.services.script_parser import PROP_COMMENT

QUANTITY_AFTER = re.compile(r"^(.*?)(?:\s+|\s*\()[x×]\s*(\d{1,3})\s*\)?$", re.IGNORECASE)
QUANTITY_BEFORE = re.compile(r"^(\d{1,3})\s*[x×]\s+(.+)$", re.IGNORECASE)


@dataclass
class ScriptProp:
    name: str
    quantity: int = 1


def parse_prop(text: str) -> ScriptProp:
    """"servo x4", "servo (x4)" and "4 x servo" are four servos."""
    text = text.strip()
    after = QUANTITY_AFTER.match(text)
    if after and after.group(1).strip():
        return ScriptProp(after.group(1).strip(), max(int(after.group(2)), 1))
    before = QUANTITY_BEFORE.match(text)
    if before:
        return ScriptProp(before.group(2).strip(), max(int(before.group(1)), 1))
    return ScriptProp(text)


def props_in(markdown: str) -> List[ScriptProp]:
    """The props a shot's text names, in order; a prop named twice is counted once, with the larger number."""
    found: List[ScriptProp] = []
    for raw in (markdown or "").replace("\r\n", "\n").split("\n"):
        match = PROP_COMMENT.match(raw.strip())
        if not match:
            continue
        for piece in match.group(1).split(","):
            if not piece.strip():
                continue
            prop = parse_prop(piece)
            same = next((p for p in found if p.name.lower() == prop.name.lower()), None)
            if same:
                same.quantity = max(same.quantity, prop.quantity)
            elif prop.name:
                found.append(prop)
    return found
