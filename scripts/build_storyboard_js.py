"""
Build app/static/js/storyboard_detail.js from the parts in
app/static/js/storyboard/ (issue #68).

The project page's script is split into files by what it does, but the
browser still gets one file, so the split costs no extra request. The parts
are classic scripts that share globals, joined in the order below. Edit a
part, then run:

    python scripts/build_storyboard_js.py

tests/test_storyboard_js_build.py fails when the built file is out of date.
"""
from pathlib import Path

JS = Path(__file__).resolve().parent.parent / "app" / "static" / "js"
PARTS_DIR = JS / "storyboard"
OUTPUT = JS / "storyboard_detail.js"

# Load order matters: later parts use what earlier ones define at the top level
PARTS = [
    "page.js",            # sign-in check, page load
    "views.js",           # Script and Storyboard views
    "sheet.js",           # the sheet of scenes and shots, adding, dragging
    "cards.js",           # shot types, the card editor, saving a card
    "actions.js",         # project menu: archive, exports, delete
    "editor.js",          # the script editor, saving, parsing, status bar
    "realtime.js",        # WebSocket collaboration
    "layout.js",          # pane divider, filmstrip, time rail, playhead
    "characters.js",      # characters and locations
    "pdf_lists.js",       # script PDF pane, production lists
    "notes_comments.js",  # notes pane, comments
]

HEADER = "// Built from js/storyboard/ by scripts/build_storyboard_js.py; edit those (#68)\n"


def build() -> str:
    """The text of the built file."""
    return HEADER + "\n".join((PARTS_DIR / name).read_text() for name in PARTS)


if __name__ == "__main__":
    OUTPUT.write_text(build())
    print(f"Wrote {OUTPUT}")
