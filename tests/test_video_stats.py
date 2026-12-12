"""
Daily video stats (issue #203): public counts from the Data API, typed numbers,
YouTube Studio CSV imports, the milestones and the once-a-day job.
"""
import asyncio
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest

from app.models import JobRun, PublishedVideo, VideoStat
from app.services import video_stats
from app.services.video_stats import StatsImportError, milestones, parse_studio_csv
from tests.conftest import TestingSessionLocal
from tests.test_published_videos import ID, link, lookup, project  # noqa: F401  (fixtures)

TODAY = datetime.now(timezone.utc).date()


def stats_api(handler):
    return httpx.MockTransport(handler)


def counts_handler(seen=None, views="1500", title=None, image=b"thumb-1"):
    def handler(request):
        if request.url.host == "i.ytimg.com":
            return httpx.Response(200, content=image) if image else httpx.Response(404)
        if seen is not None:
            seen.append(request.url.params["id"])
        ids = request.url.params["id"].split(",")
        return httpx.Response(200, json={"items": [
            {"id": video_id, "statistics": {"viewCount": views, "likeCount": "40"},
             "snippet": {"title": title} if title else {}} for video_id in ids
            if video_id != "privatevid0"
        ]})
    return handler


@pytest.fixture
def video(client, auth_headers, project, lookup):  # noqa: F811
    lookup["details"].published_at = datetime(2026, 11, 1, 17, tzinfo=timezone.utc)
    return link(client, auth_headers, project["id"], url=ID).json()


def base(project, video):  # noqa: F811
    return f"/api/storyboards/{project['id']}/videos/{video['id']}/stats"


class TestPublicCounts:
    def test_fetch_batches_and_leaves_hidden_counts_unknown(self, monkeypatch):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        monkeypatch.setattr(video_stats, "DATA_API_BATCH", 2)
        seen = []
        ids = ["a" * 11, "b" * 11, "c" * 11]
        counts = asyncio.run(video_stats.fetch_public_counts(ids, transport=stats_api(counts_handler(seen))))
        assert seen == ["aaaaaaaaaaa,bbbbbbbbbbb", "ccccccccccc"]
        assert counts["a" * 11] == {"views": 1500, "likes": 40, "comments": None, "title": None,
                                    "thumbnail_url": None}

    def test_sync_stores_today_and_keeps_typed_numbers(self, monkeypatch, db, video):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        row = PublishedVideo(storyboard_id=video["storyboard_id"], video_id="privatevid0", kind="main")
        db.add(row)
        stored_video = db.get(PublishedVideo, video["id"])
        video_stats.record_stats(db, stored_video, TODAY, {"impressions": 9000, "ctr_percent": 5.5}, "manual")
        db.commit()
        stored, error = asyncio.run(video_stats.sync_public_stats(db, TODAY, transport=stats_api(counts_handler())))
        assert (stored, error) == (1, None)
        stat = db.query(VideoStat).filter_by(published_video_id=video["id"], day=TODAY).one()
        assert (stat.views, stat.likes, stat.impressions, stat.ctr_percent, stat.source) == (1500, 40, 9000, 5.5,
                                                                                            "youtube")

    def test_failure_stores_nothing(self, monkeypatch, db, video):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        stored, error = asyncio.run(video_stats.sync_public_stats(
            db, TODAY, transport=stats_api(lambda request: httpx.Response(403, json={}))))
        assert stored == 0 and error.startswith("YouTube didn't answer")
        assert db.query(VideoStat).count() == 0

    def test_without_key_nothing_is_fetched(self, monkeypatch, db, video):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "")
        assert asyncio.run(video_stats.sync_public_stats(db, TODAY)) == (0, "YOUTUBE_API_KEY is not set")
        assert asyncio.run(video_stats.run_daily_stats(TestingSessionLocal)) is None

    def test_no_videos(self, monkeypatch, db):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        assert asyncio.run(video_stats.sync_public_stats(db, TODAY)) == (0, None)


class TestDailyJob:
    def test_runs_once_a_day_across_workers(self, monkeypatch, db, video):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        seen = []
        transport = stats_api(counts_handler(seen))
        now = datetime(2026, 12, 9, 6, tzinfo=timezone.utc)
        assert asyncio.run(video_stats.run_daily_stats(TestingSessionLocal, now, transport)) == "stored 1"
        assert asyncio.run(video_stats.run_daily_stats(TestingSessionLocal, now, transport)) is None
        assert len(seen) == 1
        run = db.query(JobRun).one()
        assert run.outcome == "stored 1" and run.finished_at is not None
        tomorrow = now + timedelta(days=1)
        assert asyncio.run(video_stats.run_daily_stats(TestingSessionLocal, tomorrow, transport)) == "stored 1"

    def test_failure_is_logged_as_the_outcome(self, monkeypatch, db, video):
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")

        async def broken(*args, **kwargs):
            raise RuntimeError("database gone")
        monkeypatch.setattr(video_stats, "sync_public_stats", broken)
        outcome = asyncio.run(video_stats.run_daily_stats(TestingSessionLocal))
        assert outcome == "failed: database gone"

    def test_loop_keeps_going_after_an_error(self, monkeypatch):
        calls = []

        async def run(factory):
            calls.append(1)
            raise RuntimeError("no table")

        async def stop(seconds):
            raise asyncio.CancelledError
        monkeypatch.setattr(video_stats, "run_daily_stats", run)
        monkeypatch.setattr(video_stats.asyncio, "sleep", stop)
        with pytest.raises(asyncio.CancelledError):
            asyncio.run(video_stats.daily_stats_loop(TestingSessionLocal))
        assert calls == [1]

    def test_app_starts_the_job_only_with_a_key(self, monkeypatch):
        from app import main
        monkeypatch.setattr(main.settings, "YOUTUBE_API_KEY", "")
        assert main.start_daily_stats() is None


class TestMilestones:
    def test_picks_the_day_or_up_to_two_days_late(self):
        video = PublishedVideo(published_at=datetime(2026, 11, 1, 17, tzinfo=timezone.utc))
        rows = [VideoStat(day=date(2026, 11, 2), views=100), VideoStat(day=date(2026, 11, 10), views=900),
                VideoStat(day=date(2026, 12, 2), views=5000)]
        marks = milestones(video, rows)
        assert marks["24h"].views == 100
        assert marks["7d"].views == 900  # due Nov 8, two days late
        assert marks["28d"] is None  # due Nov 29, Dec 2 is too late
        assert milestones(PublishedVideo(), rows) == {"24h": None, "7d": None, "28d": None}


class TestStudioCsv:
    def test_daily_export_becomes_totals_to_each_day(self):
        text = ("﻿Date,Views,Watch time (hours),Subscribers,Impressions,"
                "Impressions click-through rate (%),Average view duration,Average percentage viewed (%)\n"
                "Total,300,10,6,4000,5,0:03:00,40\n"
                "2026-11-02,100,2.5,2,1000,4,0:02:00,30\n"
                "\"Nov 3, 2026\",200,7.5,4,3000,6,0:03:30,45\n")
        days = parse_studio_csv(text, ID, TODAY)
        assert [day for day, _ in days] == [date(2026, 11, 2), date(2026, 11, 3)]
        last = days[-1][1]
        assert (last["views"], last["watch_minutes"], last["subscribers_gained"], last["impressions"]) == (
            300, 600, 6, 4000)
        assert last["ctr_percent"] == 5.5  # (4*1000 + 6*3000) / 4000
        assert last["avg_view_seconds"] == 180  # (120*100 + 210*200) / 300
        assert last["avg_view_percent"] == 40.0

    def test_totals_export_goes_on_the_given_day(self):
        text = ("Content,Video title,Views,Impressions,Impressions click-through rate (%),Likes\n"
                "Total,,9999,1,1,1\n"
                f"{ID},Robot arm,1234,\"12,000\",4.2,88\n")
        days = parse_studio_csv(text, ID, date(2026, 12, 1))
        assert days == [(date(2026, 12, 1), {"views": 1234, "impressions": 12000, "ctr_percent": 4.2, "likes": 88})]

    @pytest.mark.parametrize("text, message", [
        ("Views\n", "no rows"),
        ("Colour,Mood\nred,happy\n", "No YouTube Studio columns"),
        ("Content,Views\nzzzzzzzzzzz,5\n", "no row for video"),
        ("Date,Views\nsoon,\n", "No rows with numbers"),
    ])
    def test_refused(self, text, message):
        with pytest.raises(StatsImportError, match=message):
            parse_studio_csv(text, ID, TODAY)

    def test_too_many_rows(self, monkeypatch):
        monkeypatch.setattr(video_stats, "MAX_CSV_ROWS", 2)
        with pytest.raises(StatsImportError, match="more than 2 rows"):
            parse_studio_csv("Views\n1\n2\n3\n", ID, TODAY)

    def test_odd_cells(self):
        assert video_stats._duration_seconds("1:02:03") == 3723
        assert video_stats._duration_seconds("95") == 95
        assert video_stats._duration_seconds("a:b") is None
        assert video_stats._duration_seconds("") is None
        assert video_stats._number("n/a") is None
        assert video_stats._parse_date("08/12/2026") == date(2026, 12, 8)


class TestStatsApi:
    def test_type_numbers_and_read_milestones(self, client, auth_headers, project, video):  # noqa: F811
        url = base(project, video)
        empty = client.get(url, headers=auth_headers).json()
        assert empty["days"] == [] and empty["milestones"] == {"24h": None, "7d": None, "28d": None}
        response = client.put(f"{url}/2026-11-08", headers=auth_headers,
                              json={"views": 900, "impressions": 12000, "ctr_percent": 4.5})
        assert response.status_code == 200
        body = response.json()
        assert body["milestones"]["7d"]["views"] == 900
        assert body["days"][0]["source"] == "manual"
        # Only the fields sent change; null clears one
        body = client.put(f"{url}/2026-11-08", headers=auth_headers, json={"impressions": None}).json()
        assert (body["days"][0]["views"], body["days"][0]["impressions"]) == (900, None)

    def test_refuses_future_days_and_bad_numbers(self, client, auth_headers, project, video):  # noqa: F811
        url = base(project, video)
        tomorrow = TODAY + timedelta(days=1)
        assert client.put(f"{url}/{tomorrow}", headers=auth_headers, json={"views": 1}).status_code == 422
        assert client.put(f"{url}/2026-11-08", headers=auth_headers, json={"ctr_percent": 140}).status_code == 422
        assert client.put(f"{url}/2026-11-08", headers=auth_headers, json={"views": -1}).status_code == 422

    def test_delete_a_day(self, client, auth_headers, project, video):  # noqa: F811
        url = base(project, video)
        client.put(f"{url}/2026-11-08", headers=auth_headers, json={"views": 900})
        assert client.delete(f"{url}/2026-11-08", headers=auth_headers).json()["days"] == []
        assert client.delete(f"{url}/2026-11-08", headers=auth_headers).status_code == 404

    def test_import_csv(self, client, auth_headers, project, video):  # noqa: F811
        url = base(project, video)
        text = "Date,Views,Impressions\n2026-11-02,100,1000\n2026-11-03,50,500\n2999-01-01,5,5\n"
        response = client.post(f"{url}/import", headers=auth_headers, json={"csv": text})
        assert response.json() == {"imported": 2, "first_day": "2026-11-02", "last_day": "2026-11-03"}
        days = client.get(url, headers=auth_headers).json()["days"]
        assert [(d["views"], d["source"]) for d in days] == [(100, "csv"), (150, "csv")]
        assert client.post(f"{url}/import", headers=auth_headers,
                           json={"csv": "Colour\nred\n"}).status_code == 422
        future = client.post(f"{url}/import", headers=auth_headers, json={"csv": "Date,Views\n2999-01-01,5\n"})
        assert future.status_code == 422 and "future" in future.json()["detail"]

    def test_refresh_without_key(self, client, auth_headers, project, video, monkeypatch):  # noqa: F811
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "")
        response = client.post(f"{base(project, video)}/refresh", headers=auth_headers)
        assert response.status_code == 409
        assert client.get(base(project, video), headers=auth_headers).json()["can_fetch"] is False

    def test_refresh_fetches_once_a_day(self, client, auth_headers, project, video, monkeypatch):  # noqa: F811
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        calls = []

        async def fake_sync(db, day, videos=None, transport=None):
            calls.append(day)
            return await original(db, day, videos=videos, transport=stats_api(counts_handler()))
        original = video_stats.sync_public_stats
        monkeypatch.setattr(video_stats, "sync_public_stats", fake_sync)
        url = f"{base(project, video)}/refresh"
        assert client.post(url, headers=auth_headers).json()["days"][0]["views"] == 1500
        assert client.post(url, headers=auth_headers).status_code == 200
        assert calls == [TODAY]

    def test_refresh_reports_youtube_trouble(self, client, auth_headers, project, video, monkeypatch):  # noqa: F811
        monkeypatch.setattr(video_stats.settings, "YOUTUBE_API_KEY", "key")
        results = iter([(0, "YouTube didn't answer: 500"), (0, None)])

        async def fake_sync(db, day, videos=None, transport=None):
            return next(results)
        monkeypatch.setattr(video_stats, "sync_public_stats", fake_sync)
        url = f"{base(project, video)}/refresh"
        assert client.post(url, headers=auth_headers).status_code == 502
        assert client.post(url, headers=auth_headers).status_code == 404

    def test_viewers_read_but_cannot_change(self, client, auth_headers, premium_auth_headers, premium_user,
                                            project, video):  # noqa: F811
        from app.models import CollaborationRole, StoryboardCollaborator
        db = TestingSessionLocal()
        db.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        db.close()
        url = base(project, video)
        assert client.get(url, headers=premium_auth_headers).status_code == 200
        assert client.put(f"{url}/2026-11-08", headers=premium_auth_headers, json={"views": 1}).status_code == 403
        assert client.post(f"{url}/import", headers=premium_auth_headers, json={"csv": "Views\n1\n"}).status_code == 403

    def test_unlinking_removes_the_stats(self, client, auth_headers, project, video, db):  # noqa: F811
        client.put(f"{base(project, video)}/2026-11-08", headers=auth_headers, json={"views": 900})
        client.delete(f"/api/storyboards/{project['id']}/videos/{video['id']}", headers=auth_headers)
        db.expire_all()
        assert db.query(VideoStat).count() == 0
