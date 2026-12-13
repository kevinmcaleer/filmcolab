"""
Shot kinds: what a `!` line asks for, as one of a fixed list (issue #325).

A maker video is built from a few setups (talking to camera, screen recording,
B-roll, a top-down bench) as well as film framings (wide, close-up and so on).
The kind is read from the camera direction, so it needs no field of its own:
`! TALKING HEAD`, `! SCREEN RECORDING`, `! B-ROLL` and `! TOP DOWN` each name
one. static/js/shot_kinds.js is the same rules for the page;
tests/fixtures/shot_kinds.json holds the cases both are tested against.
"""
import re
from typing import Optional

# Kind id -> the label people see, in the order the Shot type list shows them
SHOT_KIND_LABELS = {
    "talking_head": "Talking head",
    "screen_recording": "Screen recording",
    "broll": "B-roll",
    "top_down": "Top-down",
    "wide": "Wide",
    "medium": "Medium",
    "medium_close": "Medium close-up",
    "close": "Close-up",
    "extreme_close": "Extreme close-up",
    "ots": "Over the shoulder",
    "two_shot": "Two shot",
    "pov": "Point of view",
    "high_angle": "High angle",
    "low_angle": "Low angle",
    "aerial": "Aerial",
}

# The creator's setups, matched as whole words before any film framing,
# so "! B-ROLL WIDE" is B-roll and "! TOP DOWN" is not a high angle
CREATOR_KINDS = [
    ("talking_head", ["TALKING HEAD", "TALKING-HEAD", "TO CAMERA", "PIECE TO CAMERA", "PTC", "A-ROLL", "A ROLL", "AROLL"]),
    ("screen_recording", ["SCREEN", "SCREENCAST", "SCREEN CAPTURE", "SCREEN RECORDING", "DESKTOP"]),
    ("broll", ["B-ROLL", "B ROLL", "BROLL", "CUTAWAY", "CUT AWAY"]),
    ("top_down", ["TOP DOWN", "TOP-DOWN", "TOPDOWN", "FLAT LAY", "FLATLAY"]),
]

CREATOR_KINDS_SET = {kind for kind, _ in CREATOR_KINDS}


def _has_word(direction: str, term: str) -> bool:
    return re.search(r"(?<![A-Z0-9])" + re.escape(term) + r"(?![A-Z0-9])", direction) is not None


def shot_kind(camera_direction: Optional[str]) -> Optional[str]:
    """The kind of shot a camera direction names, or None when it names none."""
    direction = (camera_direction or "").upper().strip()
    if not direction:
        return None

    for kind, terms in CREATOR_KINDS:
        if any(_has_word(direction, term) for term in terms):
            return kind

    # Film framings, as the placeholder pictures have always read them
    if any(term in direction for term in ["WIDE", "WS", "ESTABLISHING", "MASTER", "FULL"]):
        return "wide"
    # MCU contains "CU", so check it before close-ups
    if "MCU" in direction:
        return "medium_close"
    if any(term in direction for term in ["CLOSE UP", "CLOSEUP", "CU", "CLOSE-UP", "CLOSE ON", "CLOSE SHOT"]):
        if any(term in direction for term in ["EXTREME", "ECU", "XCU"]):
            return "extreme_close"
        return "close"
    if any(term in direction for term in ["MEDIUM", "MS", "MID"]):
        if "CLOSE" in direction:
            return "medium_close"
        return "medium"
    if any(term in direction for term in ["OTS", "OVER THE SHOULDER", "OVER-THE-SHOULDER"]):
        return "ots"
    if any(term in direction for term in ["TWO SHOT", "TWO-SHOT", "2-SHOT", "2 SHOT"]):
        return "two_shot"
    if "POV" in direction or "POINT OF VIEW" in direction:
        return "pov"
    if any(term in direction for term in ["HIGH", "BIRD", "OVERHEAD", "TOP"]):
        return "high_angle"
    if any(term in direction for term in ["LOW", "WORM", "GROUND"]):
        return "low_angle"
    if any(term in direction for term in ["AERIAL", "DRONE", "HELICOPTER"]):
        return "aerial"
    return None


def shot_kind_label(camera_direction: Optional[str]) -> Optional[str]:
    """The label of the shot's kind, such as "Talking head", or None."""
    kind = shot_kind(camera_direction)
    return SHOT_KIND_LABELS.get(kind) if kind else None
