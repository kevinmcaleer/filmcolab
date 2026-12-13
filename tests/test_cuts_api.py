"""
Review cuts: chunked upload, processing with ffmpeg, and media serving (issue #236).
"""
import json
from fractions import Fraction
from pathlib import Path

import pytest

from app.models import Cut, CutStatus, Storyboard, StoryboardCollaborator, CollaborationRole, VideoNote, VideoNoteResolution
from app.services import cut_processing, media_storage
from app.services.media_tokens import create_media_token, media_token_opens
from tests.conftest import upload_cut


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


def shared_board(db, owner, member, role):
    storyboard = Storyboard(user_id=owner.id, title="Shared")
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=member.id, role=role))
    db.commit()
    return storyboard


class TestUpload:
    def test_upload_in_chunks_then_process(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video, chunk_size=4096)

        assert cut["status"] == "ready"
        assert cut["progress"] == 100
        assert cut["title"] == "sample cut"
        assert (cut["fps_num"], cut["fps_den"]) == (25, 1)
        assert cut["frame_count"] == 50
        assert cut["start_timecode"] == "01:00:00:00"
        assert (cut["width"], cut["height"]) == (320, 240)
        assert cut["filmstrip_frames"] == 2
        assert cut["proxy_url"].startswith(f"/api/cuts/{cut['id']}/media/proxy?token=")
        assert cut_storage.local_path(f"projects/{board.id}/cuts/{cut['id']}/source.mov").read_bytes() == sample_video.read_bytes()

    def test_resume_after_a_wrong_offset(self, client, auth_headers, board, cut_storage, sample_video):
        data = sample_video.read_bytes()
        cut = client.post(f"/api/storyboards/{board.id}/cuts",
                          json={"filename": "a.mp4", "size": len(data)}, headers=auth_headers).json()
        first = client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=data[:1000], headers=auth_headers)
        assert first.json()["received_bytes"] == 1000

        wrong = client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=data[:1000], headers=auth_headers)
        assert wrong.status_code == 409
        assert wrong.json()["detail"]["received_bytes"] == 1000

        status_now = client.get(f"/api/cuts/{cut['id']}", headers=auth_headers).json()
        assert status_now["status"] == "uploading"
        rest = client.put(f"/api/cuts/{cut['id']}/chunks?offset=1000", content=data[1000:], headers=auth_headers)
        assert rest.json()["status"] == "ready"

    def test_refuses_other_file_types(self, client, auth_headers, board, cut_storage):
        response = client.post(f"/api/storyboards/{board.id}/cuts",
                               json={"filename": "notes.pdf", "size": 10}, headers=auth_headers)
        assert response.status_code == 400

    def test_refuses_files_over_the_limit(self, client, auth_headers, board, cut_storage, monkeypatch):
        from config.settings import settings
        monkeypatch.setattr(settings, "CUT_MAX_SIZE", 100)
        response = client.post(f"/api/storyboards/{board.id}/cuts",
                               json={"filename": "a.mov", "size": 101}, headers=auth_headers)
        assert response.status_code == 413

    def test_refuses_chunks_over_the_chunk_size(self, client, auth_headers, board, cut_storage, monkeypatch):
        from config.settings import settings
        monkeypatch.setattr(settings, "CUT_CHUNK_SIZE", 10)
        cut = client.post(f"/api/storyboards/{board.id}/cuts",
                          json={"filename": "a.mov", "size": 100}, headers=auth_headers).json()
        response = client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=b"x" * 11, headers=auth_headers)
        assert response.status_code == 413

    def test_refuses_empty_and_overlong_chunks(self, client, auth_headers, board, cut_storage):
        cut = client.post(f"/api/storyboards/{board.id}/cuts",
                          json={"filename": "a.mov", "size": 5}, headers=auth_headers).json()
        assert client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=b"", headers=auth_headers).status_code == 400
        assert client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=b"123456", headers=auth_headers).status_code == 400

    def test_no_chunks_after_upload_finished(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        response = client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=b"x", headers=auth_headers)
        assert response.status_code == 409

    def test_bad_video_is_marked_failed(self, client, auth_headers, board, cut_storage):
        cut = client.post(f"/api/storyboards/{board.id}/cuts",
                          json={"filename": "broken.mov", "size": 64}, headers=auth_headers).json()
        done = client.put(f"/api/cuts/{cut['id']}/chunks?offset=0", content=b"\0" * 64, headers=auth_headers).json()
        assert done["status"] == "failed"
        assert done["error"]
        assert done["proxy_url"] is None


class TestAccess:
    def test_viewer_can_list_but_not_upload(self, client, auth_headers, db, premium_user, test_user, cut_storage):
        storyboard = shared_board(db, premium_user, test_user, CollaborationRole.VIEWER)
        assert client.get(f"/api/storyboards/{storyboard.id}/cuts", headers=auth_headers).status_code == 200
        response = client.post(f"/api/storyboards/{storyboard.id}/cuts",
                               json={"filename": "a.mov", "size": 10}, headers=auth_headers)
        assert response.status_code == 403

    def test_editor_can_upload(self, client, auth_headers, db, premium_user, test_user, cut_storage, sample_video):
        storyboard = shared_board(db, premium_user, test_user, CollaborationRole.EDITOR)
        assert upload_cut(client, auth_headers, storyboard.id, sample_video)["status"] == "ready"

    def test_outsider_cannot_see_cut(self, client, auth_headers, pro_auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        assert client.get(f"/api/cuts/{cut['id']}", headers=pro_auth_headers).status_code == 403
        assert client.get(f"/api/storyboards/{board.id}/cuts", headers=pro_auth_headers).status_code == 403

    def test_unknown_cut(self, client, auth_headers):
        assert client.get("/api/cuts/999", headers=auth_headers).status_code == 404

    def test_media_token_cannot_call_the_api(self, client, board, test_user):
        token = create_media_token(1)
        response = client.get("/api/storyboards", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 403


class TestManage:
    def test_list_counts_open_notes(self, client, auth_headers, board, cut_storage, sample_video, db):
        """The Edit page points at a cut whose notes are still open (issue #432)"""
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        thread = VideoNote(cut_id=cut["id"], start_frame=1, content="Trim", author_name="Sam")
        done = VideoNote(cut_id=cut["id"], start_frame=2, content="Louder", author_name="Sam",
                         resolution=VideoNoteResolution.DONE)
        db.add_all([thread, done])
        db.commit()
        db.add(VideoNote(cut_id=cut["id"], start_frame=1, content="Agreed", author_name="Kev", parent_id=thread.id))
        db.commit()
        listed = client.get(f"/api/storyboards/{board.id}/cuts", headers=auth_headers).json()
        assert listed[0]["open_notes"] == 1

    def test_list_rename_delete(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        listed = client.get(f"/api/storyboards/{board.id}/cuts", headers=auth_headers).json()
        assert [c["id"] for c in listed] == [cut["id"]]

        renamed = client.patch(f"/api/cuts/{cut['id']}", json={"title": " Rough cut 1 "}, headers=auth_headers)
        assert renamed.json()["title"] == "Rough cut 1"

        assert client.delete(f"/api/cuts/{cut['id']}", headers=auth_headers).status_code == 204
        assert client.get(f"/api/storyboards/{board.id}/cuts", headers=auth_headers).json() == []
        assert cut_storage.local_path(f"projects/{board.id}/cuts/{cut['id']}/proxy.mp4") is None


class TestMedia:
    def test_proxy_answers_range_requests(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        whole = client.get(cut["proxy_url"])
        assert whole.status_code == 200
        assert whole.headers["content-type"] == "video/mp4"
        assert whole.headers["accept-ranges"] == "bytes"

        part = client.get(cut["proxy_url"], headers={"Range": "bytes=0-99"})
        assert part.status_code == 206
        assert part.content == whole.content[:100]

    def test_poster_and_filmstrip(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        for url in (cut["poster_url"], cut["filmstrip_url"]):
            response = client.get(url)
            assert response.status_code == 200
            assert response.content[:2] == b"\xff\xd8"  # JPEG

    def test_refuses_without_a_token_for_this_cut(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)
        assert client.get(f"/api/cuts/{cut['id']}/media/proxy").status_code == 403
        other = create_media_token(cut["id"] + 1)
        assert client.get(f"/api/cuts/{cut['id']}/media/proxy?token={other}").status_code == 403
        assert client.get(f"/api/cuts/{cut['id']}/media/source?token=x").status_code == 404

    def test_not_ready_and_missing_files(self, client, auth_headers, board, cut_storage, db):
        cut = client.post(f"/api/storyboards/{board.id}/cuts",
                          json={"filename": "a.mov", "size": 10}, headers=auth_headers).json()
        token = create_media_token(cut["id"])
        assert client.get(f"/api/cuts/{cut['id']}/media/proxy?token={token}").status_code == 404

        row = db.get(Cut, cut["id"])
        row.proxy_key = "projects/x/gone.mp4"
        db.commit()
        assert client.get(f"/api/cuts/{cut['id']}/media/proxy?token={token}").status_code == 404

    def test_bucket_storage_redirects_to_a_presigned_url(self, client, auth_headers, board, cut_storage, sample_video):
        cut = upload_cut(client, auth_headers, board.id, sample_video)

        class FakeClient:
            def generate_presigned_url(self, operation, Params, ExpiresIn):
                return f"https://bucket.example/{Params['Key']}?expires={ExpiresIn}"

        media_storage.set_storage(media_storage.S3Storage("films", FakeClient()))
        response = client.get(cut["proxy_url"], follow_redirects=False)
        assert response.status_code == 302
        assert response.headers["location"].startswith(f"https://bucket.example/projects/{board.id}/cuts/")


class TestProcessingHelpers:
    def test_parse_probe_prefers_average_frame_rate_and_finds_timecode(self):
        data = {
            "streams": [
                {"codec_type": "video", "avg_frame_rate": "30000/1001", "r_frame_rate": "60/1",
                 "duration": "10.01", "width": 1920, "height": 1080},
                {"codec_type": "data", "tags": {"timecode": "10:00:00;00"}},
            ],
            "format": {"duration": "10.01"},
        }
        info = cut_processing.parse_probe(data)
        assert info.fps == Fraction(30000, 1001)
        assert info.frame_count == 300
        assert info.start_timecode == "10:00:00;00"

    def test_parse_probe_falls_back(self):
        data = {"streams": [{"codec_type": "video", "avg_frame_rate": "0/0", "r_frame_rate": "24/1"}],
                "format": {"duration": "2"}}
        info = cut_processing.parse_probe(data)
        assert info.fps == 24 and info.frame_count == 48 and info.start_timecode == "00:00:00:00"

    def test_parse_probe_needs_video(self):
        with pytest.raises(ValueError):
            cut_processing.parse_probe({"streams": [{"codec_type": "audio"}]})
        with pytest.raises(ValueError):
            cut_processing.parse_probe({"streams": [{"codec_type": "video", "avg_frame_rate": "0/0", "r_frame_rate": "0/0"}]})

    @pytest.mark.parametrize("line,expected", [
        ("out_time_us=5000000", 50), ("out_time_ms=20000000", 99), ("frame=12", None),
        ("out_time_us=N/A", None),
    ])
    def test_progress_percent(self, line, expected):
        assert cut_processing.progress_percent(line, 10.0) == expected

    def test_filmstrip_plan(self):
        assert cut_processing.filmstrip_plan(0.5) == (1, 0.5)
        assert cut_processing.filmstrip_plan(600) == (100, 6.0)
        assert cut_processing.filmstrip_plan(0) == (1, 1.0)

    def test_resume_unfinished_requeues_processing_cuts(self, db, board, monkeypatch):
        db.add_all([
            Cut(storyboard_id=board.id, title="a", original_filename="a.mov", size_bytes=1, status=CutStatus.PROCESSING),
            Cut(storyboard_id=board.id, title="b", original_filename="b.mov", size_bytes=1, status=CutStatus.READY),
        ])
        db.commit()
        queued = []
        monkeypatch.setattr(cut_processing, "enqueue", queued.append)
        assert cut_processing.resume_unfinished(db) == 1
        assert len(queued) == 1

    def test_process_missing_cut_does_nothing(self, db):
        from tests.conftest import TestingSessionLocal
        cut_processing.process_cut(12345, TestingSessionLocal)

    def test_media_token_scope(self):
        assert media_token_opens(create_media_token(3), 3)
        assert not media_token_opens(create_media_token(3), 4)
        assert not media_token_opens("nonsense", 3)


class TestLocalStorage:
    def test_keys_cannot_escape_the_folder(self, tmp_path):
        storage = media_storage.LocalStorage(tmp_path)
        with pytest.raises(ValueError):
            storage.local_path("../secrets")

    def test_put_and_delete(self, tmp_path):
        storage = media_storage.LocalStorage(tmp_path / "store")
        source = tmp_path / "file.txt"
        source.write_text("hi")
        storage.put("a/b.txt", source, "text/plain")
        assert storage.local_path("a/b.txt").read_text() == "hi"
        assert storage.url("a/b.txt", 60) is None
        storage.delete("a/b.txt")
        storage.delete("a/b.txt")
        assert storage.local_path("a/b.txt") is None

    def test_s3_storage_calls_the_client(self, tmp_path):
        calls = []

        class FakeClient:
            def upload_file(self, *args, **kwargs):
                calls.append(("upload", args, kwargs))

            def delete_object(self, **kwargs):
                calls.append(("delete", kwargs))

        source = tmp_path / "proxy.mp4"
        source.write_bytes(b"x")
        storage = media_storage.S3Storage("films", FakeClient())
        storage.put("k/proxy.mp4", source, "video/mp4")
        storage.delete("k/proxy.mp4")
        assert storage.local_path("k") is None
        assert calls[0][1] == (str(source), "films", "k/proxy.mp4")
        assert calls[1] == ("delete", {"Bucket": "films", "Key": "k/proxy.mp4"})
        assert not source.exists()
