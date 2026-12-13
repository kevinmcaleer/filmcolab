"""
Shorts on a cut (issue #442): ranges with real timecodes, the length warning,
the text said in them, CSV, Final Cut markers and who may change them.
"""
from types import SimpleNamespace as NS

import pytest

from app.models import CollaborationRole, CutTranscript, Storyboard, StoryboardCollaborator
from app.services.cut_shorts import (
    clamp_range, cut_timecode, frames_to_timecode, said_between, short_row, shorts_csv,
)
from app.services.fcpxml_markers import cut_markers_fcpxml, timecode_frames
from tests.conftest import make_ready_cut

WORDS = [
    {"word": "Servos", "start": 1.0, "end": 1.4}, {"word": "set", "start": 1.5, "end": 1.7},
    {"word": "the", "start": 1.7, "end": 1.8}, {"word": "size.", "start": 1.8, "end": 2.2},
    {"word": "Next,", "start": 70.0, "end": 70.4}, {"word": "wiring.", "start": 70.5, "end": 71.0},
]


def cut_ns(**overrides):
    values = dict(title="Rough cut", fps_num=25, fps_den=1, frame_count=2500, start_timecode="01:00:00:00",
                  duration_seconds=100, width=1920, height=1080, original_filename="cut.mov", shorts=[])
    values.update(overrides)
    return NS(**values)


class TestTimecodes:
    def test_frames_to_timecode(self):
        assert frames_to_timecode(90025, 25, 1) == "01:00:01:00"
        assert frames_to_timecode(0, 25, 1) == "00:00:00:00"
        assert frames_to_timecode(-5, 25, 1) == "00:00:00:00"

    def test_drop_frame_round_trips(self):
        for frames in (0, 1799, 1800, 17982, 107892, 123456):
            text = frames_to_timecode(frames, 30000, 1001, drop_frame=True)
            assert ";" in text and timecode_frames(text, 30000, 1001) == frames

    def test_on_the_cuts_own_clock(self):
        assert cut_timecode(cut_ns(), 50) == "01:00:02:00"
        assert cut_timecode(cut_ns(start_timecode=None, fps_num=None, fps_den=None), 25) == "00:00:01:00"


def test_ranges_stay_in_the_cut_start_first():
    assert clamp_range(cut_ns(), 300, 100) == (100, 300)
    assert clamp_range(cut_ns(), 2000, 9999) == (2000, 2499)


def test_a_row_has_timecodes_length_text_and_warning():
    row = short_row(cut_ns(), NS(id=1, title="Servos", start_frame=25, end_frame=74), WORDS)
    assert (row["in_timecode"], row["out_timecode"], row["seconds"], row["too_long"]) == \
        ("01:00:01:00", "01:00:03:00", 2.0, False)
    assert row["text"] == "Servos set the size."
    long_one = short_row(cut_ns(), NS(id=2, title="All", start_frame=0, end_frame=1524), None)
    assert long_one["too_long"] is True and long_one["text"] == ""
    assert said_between(WORDS, 70, 80) == "Next, wiring."


def test_csv():
    rows = [short_row(cut_ns(), NS(id=1, title="Servos, part 1", start_frame=25, end_frame=74), WORDS)]
    assert shorts_csv(rows).splitlines() == [
        "Short,In,Out,Seconds,Over limit,Text",
        '"Servos, part 1",01:00:01:00,01:00:03:00,2,,Servos set the size.',
    ]


def test_shorts_go_to_final_cut_as_ranged_markers():
    text = cut_markers_fcpxml(cut_ns(), [], [], [NS(title="Servos", start_frame=25, end_frame=74)])
    assert '<marker start="90025/25s" duration="50/25s" value="Short: Servos"/>' in text


@pytest.fixture
def cut(db, test_user, pro_user):
    board = Storyboard(user_id=test_user.id, title="Robot arm")
    db.add(board)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=board.id, user_id=pro_user.id, role=CollaborationRole.VIEWER))
    made = make_ready_cut(db, board.id, frames=2500)
    db.add(CutTranscript(cut_id=made.id, status="ready", progress=100, words=WORDS))
    db.commit()
    return made


def test_add_move_rename_list_download_and_remove(client, auth_headers, pro_auth_headers, cut):
    base = f"/api/cuts/{cut.id}/shorts"
    made = client.post(base, headers=auth_headers, json={"start_frame": 74, "end_frame": 25})
    assert made.status_code == 201
    short = made.json()
    assert (short["title"], short["start_frame"], short["end_frame"], short["text"]) == \
        ("Short 1", 25, 74, "Servos set the size.")
    client.post(base, headers=auth_headers, json={"title": "Wiring", "start_frame": 1700, "end_frame": 1800})

    moved = client.put(f"{base}/{short['id']}", headers=auth_headers, json={"end_frame": 1600, "title": " Hook "}).json()
    assert (moved["title"], moved["end_frame"], moved["too_long"]) == ("Hook", 1600, True)
    assert client.put(f"{base}/{short['id']}", headers=auth_headers, json={"title": " "}).status_code == 400

    listed = client.get(base, headers=pro_auth_headers).json()
    assert listed["limit_seconds"] == 60 and [s["title"] for s in listed["shorts"]] == ["Hook", "Wiring"]
    csv = client.get(f"{base}.csv", headers=pro_auth_headers)
    assert 'filename="Rough cut Shorts.csv"' in csv.headers["content-disposition"]
    assert csv.text.splitlines()[2].startswith("Wiring,01:01:08:00,01:01:12:01")

    markers = client.get(f"/api/cuts/{cut.id}/notes/fcpxml", headers=auth_headers).text
    assert 'value="Short: Wiring"' in markers

    left = client.delete(f"{base}/{short['id']}", headers=auth_headers).json()
    assert [s["title"] for s in left["shorts"]] == ["Wiring"]


def test_viewers_cannot_change_shorts(client, auth_headers, pro_auth_headers, cut):
    base = f"/api/cuts/{cut.id}/shorts"
    assert client.post(base, headers=pro_auth_headers, json={"start_frame": 0, "end_frame": 10}).status_code == 403
    short = client.post(base, headers=auth_headers, json={"start_frame": 0, "end_frame": 10}).json()
    assert client.put(f"{base}/{short['id']}", headers=pro_auth_headers, json={"end_frame": 20}).status_code == 403
    assert client.delete(f"{base}/{short['id']}", headers=pro_auth_headers).status_code == 403


def test_a_short_from_another_cut(client, auth_headers, cut, db):
    other = make_ready_cut(db, cut.storyboard_id, title="Second")
    short = client.post(f"/api/cuts/{other.id}/shorts", headers=auth_headers, json={"start_frame": 0, "end_frame": 10}).json()
    assert client.put(f"/api/cuts/{cut.id}/shorts/{short['id']}", headers=auth_headers, json={"end_frame": 5}).status_code == 404
