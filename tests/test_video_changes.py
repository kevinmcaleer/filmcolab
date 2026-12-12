"""
Title and thumbnail changes on published videos (issue #207): found at the
daily sync or logged by hand, with views a day before and after.
"""
import asyncio
from datetime import date, timedelta

import httpx

from app.models import PublishedVideo, VideoChange, VideoStat
from app.services import video_stats
from app.services.video_stats import change_effect, views_per_day
from tests.test_published_videos import ID, link, lookup, project  # noqa: F401  (fixtures)
from tests.test_video_stats import TODAY, base, counts_handler, video  # noqa: F401  (fixtures)


def sync(db, monkeypatch, day, **handler):
    monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
    return asyncio.run(video_stats.sync_public_stats(
        db, day, transport=httpx.MockTransport(counts_handler(**handler))))


class TestFoundAtSync:
    def test_first_sync_records_then_later_changes_are_logged(self, monkeypatch, db, video):
        day1, day2, day3 = date(2026, 11, 2), date(2026, 11, 3), date(2026, 11, 4)
        sync(db, monkeypatch, day1, title="Robot arm build", image=b"one")
        assert db.query(VideoChange).count() == 0
        stored = db.get(PublishedVideo, video["id"])
        assert stored.thumbnail_hash is not None
        sync(db, monkeypatch, day2, title="I built a robot arm", image=b"one")
        sync(db, monkeypatch, day3, title="I built a robot arm", image=b"two")
        changes = db.query(VideoChange).order_by(VideoChange.day).all()
        assert [(c.day, c.field, c.before, c.after, c.source) for c in changes] == [
            (day2, "title", "Robot arm build", "I built a robot arm", "youtube"),
            (day3, "thumbnail", None, "https://i.ytimg.com/vi/x/hq.jpg", "youtube"),
        ]
        db.refresh(stored)
        assert stored.title == "I built a robot arm"

    def test_a_missing_thumbnail_changes_nothing(self, monkeypatch, db, video):
        sync(db, monkeypatch, date(2026, 11, 2), image=None)
        stored = db.get(PublishedVideo, video["id"])
        assert stored.thumbnail_hash is None and stored.title == "Robot arm build"

    def test_untitled_video_takes_the_title_without_a_change(self, monkeypatch, db, video):
        stored = db.get(PublishedVideo, video["id"])
        stored.title = None
        stored.thumbnail_url = None
        db.commit()
        monkeypatch.setattr(video_stats, "best_thumbnail", lambda thumbnails: "https://i.ytimg.com/new.jpg")
        sync(db, monkeypatch, date(2026, 11, 2), title="Robot arm")
        db.refresh(stored)
        assert (stored.title, stored.thumbnail_url) == ("Robot arm", "https://i.ytimg.com/new.jpg")
        assert db.query(VideoChange).count() == 0


class TestEffect:
    def test_views_per_day_before_and_after(self):
        rows = [VideoStat(day=date(2026, 11, d), views=v) for d, v in ((1, 1000), (8, 1700), (15, 3800))]
        assert views_per_day(rows, date(2026, 11, 1), date(2026, 11, 8)) == 100.0
        assert change_effect(rows, date(2026, 11, 8)) == (100.0, 300.0)
        assert change_effect(rows, date(2026, 11, 20)) == (None, None)
        assert views_per_day([VideoStat(day=date(2026, 11, 1), views=1)] * 2, date(2026, 11, 1),
                             date(2026, 11, 2)) is None


class TestLoggedByHand:
    def test_title_change_updates_the_video_and_shows_its_effect(self, client, auth_headers, project, video):  # noqa: F811
        url = base(project, video)
        for day, views in ((1, 1000), (8, 1700), (15, 3800)):
            client.put(f"{url}/2026-11-{day:02d}", headers=auth_headers, json={"views": views})
        changes_url = f"/api/storyboards/{project['id']}/videos/{video['id']}/changes"
        response = client.post(changes_url, headers=auth_headers,
                               json={"field": "title", "after": "  I built a robot arm ", "day": "2026-11-08",
                                     "note": "Curiosity hook"})
        assert response.status_code == 201
        change = response.json()["changes"][0]
        assert (change["before"], change["after"], change["source"], change["note"]) == (
            "Robot arm build", "I built a robot arm", "manual", "Curiosity hook")
        assert (change["views_per_day_before"], change["views_per_day_after"]) == (100.0, 300.0)
        videos = client.get(f"/api/storyboards/{project['id']}/videos", headers=auth_headers).json()["videos"]
        assert videos[0]["title"] == "I built a robot arm"

    def test_thumbnail_change_and_checks(self, client, auth_headers, project, video, db):  # noqa: F811
        changes_url = f"/api/storyboards/{project['id']}/videos/{video['id']}/changes"
        stored = db.get(PublishedVideo, video["id"])
        stored.thumbnail_hash = "abc"
        db.commit()
        body = client.post(changes_url, headers=auth_headers, json={"field": "thumbnail"}).json()
        assert body["changes"][0]["day"] == TODAY.isoformat()
        db.refresh(stored)
        assert stored.thumbnail_hash is None and stored.thumbnail_url == "https://i.ytimg.com/vi/x/hq.jpg"
        client.post(changes_url, headers=auth_headers,
                    json={"field": "thumbnail", "after": "https://example.com/new.png"})
        db.refresh(stored)
        assert stored.thumbnail_url == "https://example.com/new.png"
        bad = [
            {"field": "thumbnail", "after": "http://example.com/a.png"},
            {"field": "title", "after": "  "},
            {"field": "title", "after": "Later", "day": (TODAY + timedelta(days=1)).isoformat()},
            {"field": "description", "after": "x"},
        ]
        assert [client.post(changes_url, headers=auth_headers, json=b).status_code for b in bad] == [422] * 4

    def test_delete_a_change(self, client, auth_headers, project, video):  # noqa: F811
        changes_url = f"/api/storyboards/{project['id']}/videos/{video['id']}/changes"
        change_id = client.post(changes_url, headers=auth_headers,
                                json={"field": "title", "after": "New"}).json()["changes"][0]["id"]
        assert client.delete(f"{changes_url}/{change_id}", headers=auth_headers).json()["changes"] == []
        assert client.delete(f"{changes_url}/{change_id}", headers=auth_headers).status_code == 404

    def test_viewers_cannot_log(self, client, auth_headers, premium_auth_headers, premium_user, project, video):  # noqa: F811
        from app.models import CollaborationRole, StoryboardCollaborator
        from tests.conftest import TestingSessionLocal
        session = TestingSessionLocal()
        session.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=premium_user.id,
                                           role=CollaborationRole.VIEWER))
        session.commit()
        session.close()
        changes_url = f"/api/storyboards/{project['id']}/videos/{video['id']}/changes"
        assert client.post(changes_url, headers=premium_auth_headers,
                           json={"field": "title", "after": "x"}).status_code == 403
