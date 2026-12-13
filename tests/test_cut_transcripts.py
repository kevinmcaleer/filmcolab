"""
Transcribing a cut (issue #440): the background job (with a stand-in engine
and real ffmpeg for the audio), the API, captions, and the off switch.
"""
import pytest

from app.models import CollaborationRole, Cut, CutStatus, CutTranscript, Storyboard, StoryboardCollaborator
from app.services import cut_transcripts
from app.services.cut_transcripts import caption_cues, caption_time, clean_words, to_srt, to_vtt
from config.settings import settings
from tests.conftest import TestingSessionLocal, make_ready_cut, upload_cut

WORDS = [
    {"word": "Hello", "start": 0.0, "end": 0.4},
    {"word": "and", "start": 0.5, "end": 0.6},
    {"word": "welcome.", "start": 0.6, "end": 1.6},
    {"word": "Today", "start": 3.0, "end": 3.3},
    {"word": "we", "start": 3.3, "end": 3.4},
    {"word": "build", "start": 3.4, "end": 3.8},
    {"word": "a", "start": 3.8, "end": 3.9},
    {"word": "robot", "start": 3.9, "end": 4.5},
]


@pytest.fixture
def board(db, test_user, pro_user):
    storyboard = Storyboard(user_id=test_user.id, title="Robot arm")
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=pro_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    return storyboard


@pytest.fixture
def engine_calls(monkeypatch):
    """Transcribe inline with a stand-in engine that checks it got a WAV."""
    calls = []

    def engine(wav, on_progress):
        calls.append(wav.read_bytes()[:4])
        on_progress(50)
        return "en", [dict(word) for word in reversed(WORDS)] + [{"word": " ", "start": 9, "end": 9}]

    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "faster-whisper")
    monkeypatch.setattr(cut_transcripts, "enqueue_transcript",
                        lambda cut_id: cut_transcripts.transcribe_cut(cut_id, TestingSessionLocal, engine=engine))
    return calls


@pytest.fixture
def cut(client, auth_headers, board, cut_storage, sample_video, db):
    return db.get(Cut, upload_cut(client, auth_headers, board.id, sample_video)["id"])


def test_none_until_asked(client, pro_auth_headers, cut, monkeypatch):
    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "faster-whisper")
    body = client.get(f"/api/cuts/{cut.id}/transcript", headers=pro_auth_headers).json()
    assert body == {"status": "none", "progress": 0, "available": True, "language": None, "engine": None,
                    "error": None, "words": []}


def test_transcribe_then_read_and_download(client, auth_headers, pro_auth_headers, cut, engine_calls):
    started = client.post(f"/api/cuts/{cut.id}/transcript", headers=auth_headers)
    assert started.status_code == 202
    assert engine_calls == [b"RIFF"]
    body = client.get(f"/api/cuts/{cut.id}/transcript", headers=pro_auth_headers).json()
    assert (body["status"], body["progress"], body["language"], body["engine"]) == ("ready", 100, "en", "custom")
    assert [w["word"] for w in body["words"]] == [w["word"] for w in WORDS]

    srt = client.get(f"/api/cuts/{cut.id}/transcript.srt", headers=pro_auth_headers)
    assert srt.status_code == 200 and 'filename="sample cut.srt"' in srt.headers["content-disposition"]
    assert srt.text.startswith("1\n00:00:00,000 --> 00:00:01,600\nHello and welcome.\n")
    vtt = client.get(f"/api/cuts/{cut.id}/transcript.vtt", headers=pro_auth_headers)
    assert vtt.text.startswith("WEBVTT\n\n00:00:00.000 --> 00:00:01.600\nHello and welcome.\n")


def test_only_editors_start_and_not_twice(client, auth_headers, pro_auth_headers, cut, db, monkeypatch):
    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "faster-whisper")
    monkeypatch.setattr(cut_transcripts, "enqueue_transcript", lambda cut_id: None)
    assert client.post(f"/api/cuts/{cut.id}/transcript", headers=pro_auth_headers).status_code == 403
    assert client.post(f"/api/cuts/{cut.id}/transcript", headers=auth_headers).json()["status"] == "queued"
    again = client.post(f"/api/cuts/{cut.id}/transcript", headers=auth_headers)
    assert again.status_code == 409
    assert client.get(f"/api/cuts/{cut.id}/transcript.srt", headers=auth_headers).status_code == 404
    assert cut_transcripts.resume_unfinished(db) == 1


def test_turned_off(client, auth_headers, cut, monkeypatch):
    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "off")
    assert client.get(f"/api/cuts/{cut.id}/transcript", headers=auth_headers).json()["available"] is False
    response = client.post(f"/api/cuts/{cut.id}/transcript", headers=auth_headers)
    assert response.status_code == 503 and "turned off" in response.json()["detail"]
    with pytest.raises(cut_transcripts.TranscribeError):
        cut_transcripts.get_engine()


def test_a_cut_still_processing_waits(client, auth_headers, board, db, monkeypatch):
    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "faster-whisper")
    busy = make_ready_cut(db, board.id)
    busy.status = CutStatus.PROCESSING
    db.commit()
    assert client.post(f"/api/cuts/{busy.id}/transcript", headers=auth_headers).status_code == 400


def test_failures_are_shown_on_the_transcript(board, db, cut_storage, monkeypatch):
    monkeypatch.setattr(settings, "TRANSCRIBE_ENGINE", "faster-whisper")
    bare = make_ready_cut(db, board.id)
    bare.source_key = None
    db.add(CutTranscript(cut_id=bare.id))
    db.commit()
    cut_transcripts.transcribe_cut(bare.id, TestingSessionLocal, engine=lambda wav, report: ("en", []))
    db.expire_all()
    assert (bare.transcript.status, bare.transcript.error) == ("failed", "This cut's original file isn't stored, so frames can't be taken from it.")

    def broken(wav, report):
        raise RuntimeError("model fell over")
    bare.source_key = "nowhere.mov"
    db.commit()
    monkeypatch.setattr(cut_transcripts.subprocess, "run", lambda *a, **k: None)
    monkeypatch.setattr("app.services.cut_frames.source_input", lambda cut: "x.mov")
    cut_transcripts.transcribe_cut(bare.id, TestingSessionLocal, engine=broken)
    db.expire_all()
    assert bare.transcript.error.startswith("Couldn't transcribe this cut")
    cut_transcripts.transcribe_cut(99999, TestingSessionLocal)  # no cut: nothing happens


def test_captions():
    assert caption_time(3723.4567, ",") == "01:02:03,457"
    cues = caption_cues(WORDS)
    assert [(c.start, c.end, c.text) for c in cues] == [(0.0, 1.6, "Hello and welcome."), (3.0, 4.5, "Today we build a robot")]
    long = [{"word": f"word{i}", "start": i * 0.5, "end": i * 0.5 + 0.4} for i in range(30)]
    assert all(c.end - c.start <= 6.0 and len(c.text) <= 84 for c in caption_cues(long))
    assert to_srt([]) == "" and to_vtt([]) == "WEBVTT\n\n"
    assert clean_words([{"word": " hi ", "start": 2, "end": 1}, {"word": "", "start": 0}]) == [
        {"word": "hi", "start": 2.0, "end": 2.0}]
