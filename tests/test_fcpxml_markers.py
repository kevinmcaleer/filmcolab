"""
A cut's notes as Final Cut Pro markers (epic #252): the file and its download.
"""
import xml.etree.ElementTree as ET
from types import SimpleNamespace as NS

import pytest

from app.models import CutStatus, Storyboard, VideoNote
from app.services.fcpxml_markers import (
    cut_markers_fcpxml,
    note_marker,
    rational,
    timecode_frames,
)
from tests.conftest import make_ready_cut


def note(start, end=None, status="open", note_type="general", content="Too dark", replies=()):
    return NS(start_frame=start, end_frame=end, status=status, note_type=note_type, content=content,
              author_name="Sam", replies=list(replies))


def cut_ns(**overrides):
    values = dict(title="Rough cut", fps_num=25, fps_den=1, frame_count=250, duration_seconds=10,
                  start_timecode="01:00:00:00", width=1920, height=1080, original_filename="Rough cut.mov")
    values.update(overrides)
    return NS(**values)


class TestTimes:
    def test_rational_times(self):
        assert rational(0, 25, 1) == "0s"
        assert rational(50, 25, 1) == "50/25s"
        assert rational(1, 30000, 1001) == "1001/30000s"

    def test_timecodes_count_frames_and_drop_frame_skips_numbers(self):
        assert timecode_frames("01:00:00:00", 25, 1) == 90000
        assert timecode_frames("00:00:01:05", 25, 1) == 30
        # 29.97 drop-frame: an hour of timecode is 107,892 real frames
        assert timecode_frames("01:00:00;00", 30000, 1001) == 107892
        assert timecode_frames("00:01:00;02", 30000, 1001) == 1800
        assert timecode_frames("junk", 25, 1) == 0
        assert timecode_frames(None, 25, 1) == 0


class TestNoteMarkers:
    def test_status_sets_the_kind_of_marker(self):
        _, open_ = note_marker(note(10), 0, 25, 1, 249)
        _, done = note_marker(note(10, status="done"), 0, 25, 1, 249)
        _, skipped = note_marker(note(10, status="wont_do"), 0, 25, 1, 249)
        assert open_["completed"] == "0"
        assert done["completed"] == "1"
        assert "completed" not in skipped
        assert skipped["value"] == "Won't do. General: Too dark"

    def test_ranges_last_their_frames_and_replies_go_in_the_note(self):
        reply = NS(author_name="Kev", content="Fixed")
        tag, marker = note_marker(note(25, 74, note_type="cut", content="Trim", replies=[reply]), 90000, 25, 1, 249)
        assert tag == "marker"
        assert marker["start"] == "90025/25s"
        assert marker["duration"] == "50/25s"
        assert marker["value"] == "Cut: Trim"
        assert marker["note"] == "Sam: Trim\nKev: Fixed"

    def test_anchors_past_the_end_are_kept_on_the_clip(self):
        _, marker = note_marker(note(400, 500), 0, 25, 1, 249)
        assert (marker["start"], marker["duration"]) == ("249/25s", "1/25s")


class TestFile:
    def test_a_project_with_the_clip_and_its_markers_in_time_order(self):
        chapters = [NS(title="Intro", start_frame=0), NS(title="Demo", start_frame=100)]
        notes = [note(150, status="done", content="Logo"), note(20, content="Blur\x01 face")]
        text = cut_markers_fcpxml(cut_ns(), notes, chapters)
        assert text.startswith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>')
        root = ET.fromstring(text.split("\n", 2)[2])
        assert root.get("version") == "1.10"
        fmt = root.find("resources/format")
        assert (fmt.get("frameDuration"), fmt.get("width")) == ("1/25s", "1920")
        assert root.find("resources/asset/media-rep").get("src") == "file:///Rough%20cut.mov"
        sequence = root.find("library/event/project/sequence")
        assert (sequence.get("tcStart"), sequence.get("tcFormat")) == ("90000/25s", "NDF")
        clip = sequence.find("spine/asset-clip")
        assert clip.get("start") == "90000/25s"
        assert [(m.tag, m.get("value")) for m in clip] == [
            ("chapter-marker", "Intro"), ("marker", "General: Blur face"),
            ("chapter-marker", "Demo"), ("marker", "General: Logo"),
        ]
        assert [m.get("completed") for m in clip.findall("marker")] == ["0", "1"]

    def test_drop_frame_cut(self):
        text = cut_markers_fcpxml(cut_ns(fps_num=30000, fps_den=1001, start_timecode="00:00:00;00",
                                         width=None, frame_count=None, duration_seconds=2), [note(0)])
        root = ET.fromstring(text.split("\n", 2)[2])
        assert root.find("resources/format").get("width") is None
        assert root.find("library/event/project/sequence").get("tcFormat") == "DF"
        assert root.find(".//marker").get("start") == "0s"


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


class TestDownload:
    def test_members_get_the_file(self, client, auth_headers, db, board):
        cut = make_ready_cut(db, board.id, title="Client edit")
        created = client.post(f"/api/cuts/{cut.id}/notes", json={"start_frame": 30, "content": "Blur this"},
                              headers=auth_headers).json()
        client.post(f"/api/video-notes/{created['id']}/resolve", json={"resolution": "done"}, headers=auth_headers)
        client.post(f"/api/cuts/{cut.id}/notes", json={"start_frame": 60, "content": "Louder"}, headers=auth_headers)

        response = client.get(f"/api/cuts/{cut.id}/notes/fcpxml", headers=auth_headers)
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("application/xml")
        assert response.headers["content-disposition"] == "attachment; filename*=UTF-8''Client%20edit%20notes.fcpxml"
        root = ET.fromstring(response.text.split("\n", 2)[2])
        markers = root.findall(".//marker")
        assert [(m.get("value"), m.get("completed")) for m in markers] == [
            ("General: Blur this", "1"), ("General: Louder", "0"),
        ]
        assert db.query(VideoNote).count() == 2

    def test_outsiders_and_unready_cuts(self, client, auth_headers, pro_auth_headers, db, board):
        cut = make_ready_cut(db, board.id)
        assert client.get(f"/api/cuts/{cut.id}/notes/fcpxml", headers=pro_auth_headers).status_code == 403
        assert client.get(f"/api/cuts/{cut.id}/notes/fcpxml").status_code in (401, 403)
        cut.status = CutStatus.PROCESSING
        db.commit()
        assert client.get(f"/api/cuts/{cut.id}/notes/fcpxml", headers=auth_headers).status_code == 409
