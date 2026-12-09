"""
Release notes behind the What's new card: the note files, parsing and the API.
"""
import re
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import release_notes
from config.settings import settings
from app.services.release_notes import (
    NAME_PATTERN, NOTES_DIR, blocks, day_label, load_notes, parse_note, spans,
)

client = TestClient(app)
NOTE_FILES = sorted(p.name for p in NOTES_DIR.iterdir() if not p.name.startswith("."))


@pytest.mark.parametrize("file_name", NOTE_FILES)
def test_note_file_follows_the_format(file_name):
    assert file_name.endswith(".md"), "name it YYYY-MM-DD-short-name.md"
    note_id = file_name[:-3]
    assert NAME_PATTERN.match(note_id), "name it YYYY-MM-DD-short-name.md, lower case"
    note = parse_note(note_id, (NOTES_DIR / file_name).read_text(encoding="utf-8"))
    assert note is not None, "start with a '# Feature name' line"
    date.fromisoformat(note.date)
    assert len(note.title) <= 60, "a short feature name, 60 characters at most"
    assert re.match(r"^[A-Z0-9]", note.title), "sentence case: start with a capital"
    assert not note.title.endswith("."), "no full stop on the name"
    assert 0 < len(note.body) <= 400, "a sentence or two, 400 characters at most"
    assert "!" not in note.title + note.body, "no exclamation marks"


def test_loads_every_file_newest_first():
    ids = [n.id for n in load_notes()]
    assert len(ids) == len(NOTE_FILES)
    assert ids == sorted(ids, reverse=True)


def test_load_skips_malformed_files(tmp_path):
    (tmp_path / "2026-12-01-good.md").write_text("# Good\n\nBody.\n")
    (tmp_path / "2026-12-02-no-heading.md").write_text("Body only.\n")
    (tmp_path / "Bad-Name.md").write_text("# Bad\n\nBody.\n")
    assert [n.id for n in load_notes(tmp_path)] == ["2026-12-01-good"]


def test_parse_note_reads_name_and_body():
    note = parse_note("2026-12-08-mirror", "\r\n# Mirror a card\r\n\r\nMirror it.\r\n")
    assert note == release_notes.ReleaseNote("2026-12-08-mirror", "2026-12-08", "Mirror a card", "Mirror it.")


def test_parse_note_refuses_bad_files():
    assert parse_note("2026-12-08-mirror", "Mirror it.") is None
    assert parse_note("mirror", "# Mirror\n\nBody") is None


def test_blocks_split_paragraphs_and_lists():
    assert blocks("One line\nruns on.\n\n- First\n- Second\n  more\n\n\n") == [
        {"kind": "p", "spans": [{"kind": "text", "text": "One line runs on."}]},
        {"kind": "ul", "items": [
            [{"kind": "text", "text": "First"}],
            [{"kind": "text", "text": "Second more"}],
        ]},
    ]


def test_spans_find_bold_and_code():
    assert spans("Use **Edit** or `/`.") == [
        {"kind": "text", "text": "Use "},
        {"kind": "strong", "text": "Edit"},
        {"kind": "text", "text": " or "},
        {"kind": "code", "text": "/"},
        {"kind": "text", "text": "."},
    ]


def test_day_label_reads_the_same_everywhere():
    assert day_label("2026-12-08") == "8 December 2026"


def test_whats_new_api_lists_notes_and_build():
    body = client.get("/api/whats-new").json()
    assert body["version"] == "dev"
    assert [n["id"] for n in body["notes"]] == [n.id for n in load_notes()]
    first = body["notes"][0]
    assert set(first) == {"id", "date", "day", "title", "blocks"}


def test_health_names_the_build(monkeypatch):
    monkeypatch.setattr(settings, "BUILD_VERSION", "main-abc1234")
    assert client.get("/api/health").json() == {"status": "healthy", "version": "main-abc1234"}
