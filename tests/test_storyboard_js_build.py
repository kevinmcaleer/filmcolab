"""
storyboard_detail.js is built from the parts in js/storyboard/ (#68). These
tests fail when someone edits the built file, or a part without rebuilding.
"""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("build_storyboard_js", ROOT / "scripts" / "build_storyboard_js.py")
build_storyboard_js = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_storyboard_js)


def test_built_file_matches_its_parts():
    assert build_storyboard_js.OUTPUT.read_text() == build_storyboard_js.build(), (
        "app/static/js/storyboard_detail.js is out of date: edit the parts in "
        "app/static/js/storyboard/ and run `python scripts/build_storyboard_js.py`."
    )


def test_every_part_is_built():
    on_disk = sorted(p.name for p in build_storyboard_js.PARTS_DIR.glob("*.js"))
    assert on_disk == sorted(build_storyboard_js.PARTS), "Add the new part to PARTS in scripts/build_storyboard_js.py"
