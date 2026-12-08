"""
Published videos linked to a project (issue #201): URL parsing, the lookup
without a sign-in, the API, the project list's main video and the MCP tools.
"""
import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from app.services import youtube
from app.services.youtube import VideoDetails, VideoRefError, iso_duration_seconds, parse_video_ref, watch_url
from tests.test_mcp_server import call, token  # noqa: F401  (token is a fixture)

ID = "dQw4w9WgXcQ"


@pytest.fixture
def lookup(monkeypatch):
    """Replace the YouTube lookup; the test sets what it finds."""
    found = {"details": VideoDetails(title="Robot arm build", thumbnail_url="https://i.ytimg.com/vi/x/hq.jpg")}
    looked_up = []

    async def fake(video_id, transport=None):
        looked_up.append(video_id)
        return found["details"]
    monkeypatch.setattr(youtube, "fetch_video_details", fake)
    found["looked_up"] = looked_up
    return found


@pytest.fixture
def project(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()


def link(client, headers, project_id, **body):
    return client.post(f"/api/storyboards/{project_id}/videos", headers=headers, json=body)


class TestParseVideoRef:
    @pytest.mark.parametrize("text, kind", [
        (ID, None),
        (f"https://www.youtube.com/watch?v={ID}", None),
        (f"https://youtube.com/watch?v={ID}&t=42s", None),
        (f"m.youtube.com/watch?v={ID}", None),
        (f"https://youtu.be/{ID}?si=abc", None),
        (f"https://www.youtube.com/shorts/{ID}", "short"),
        (f"https://www.youtube.com/live/{ID}?feature=share", "live"),
        (f"https://www.youtube.com/embed/{ID}", None),
        (f"  https://youtu.be/{ID}  ", None),
    ])
    def test_accepted_forms(self, text, kind):
        assert parse_video_ref(text) == (ID, kind)

    @pytest.mark.parametrize("text", [
        "", "hello", "https://vimeo.com/123456", f"https://example.com/watch?v={ID}",
        "https://www.youtube.com/watch?v=short", "https://www.youtube.com/@kevsrobots",
    ])
    def test_refused(self, text):
        with pytest.raises(VideoRefError):
            parse_video_ref(text)

    def test_watch_url(self):
        assert watch_url(ID) == f"https://www.youtube.com/watch?v={ID}"
        assert watch_url(ID, "short") == f"https://www.youtube.com/shorts/{ID}"


class TestLookup:
    def run(self, handler):
        return asyncio.run(youtube.fetch_video_details(ID, transport=httpx.MockTransport(handler)))

    def test_oembed_without_key(self, monkeypatch):
        monkeypatch.setattr(youtube.settings, "YOUTUBE_API_KEY", "")
        seen = []

        def handler(request):
            seen.append(str(request.url))
            return httpx.Response(200, json={"title": "Robot", "thumbnail_url": "https://i.ytimg.com/a.jpg"})
        details = self.run(handler)
        assert details.title == "Robot" and details.thumbnail_url == "https://i.ytimg.com/a.jpg"
        assert details.published_at is None
        assert seen[0].startswith(youtube.OEMBED_URL)

    def test_data_api_with_key(self, monkeypatch):
        monkeypatch.setattr(youtube.settings, "YOUTUBE_API_KEY", "key")

        def handler(request):
            assert request.url.params["key"] == "key"
            return httpx.Response(200, json={"items": [{
                "snippet": {"title": "Robot", "publishedAt": "2026-12-01T17:00:00Z",
                            "thumbnails": {"high": {"url": "https://i.ytimg.com/h.jpg"},
                                           "default": {"url": "https://i.ytimg.com/d.jpg"}}},
                "contentDetails": {"duration": "PT12M5S"},
            }]})
        details = self.run(handler)
        assert details.thumbnail_url == "https://i.ytimg.com/h.jpg"
        assert details.duration_seconds == 725
        assert details.published_at == datetime(2026, 12, 1, 17, tzinfo=timezone.utc)

    def test_data_api_unknown_video(self, monkeypatch):
        monkeypatch.setattr(youtube.settings, "YOUTUBE_API_KEY", "key")
        assert self.run(lambda request: httpx.Response(200, json={"items": []})) == VideoDetails()

    def test_failure_gives_empty_details(self, monkeypatch):
        monkeypatch.setattr(youtube.settings, "YOUTUBE_API_KEY", "")
        assert self.run(lambda request: httpx.Response(404)) == VideoDetails()

    @pytest.mark.parametrize("value, seconds", [
        ("PT12M5S", 725), ("PT1H", 3600), ("P1DT1S", 86401), ("PT45S", 45), ("P0D", 0), ("", None), ("junk", None),
    ])
    def test_iso_duration(self, value, seconds):
        assert iso_duration_seconds(value) == seconds


class TestVideosApi:
    def test_link_looks_up_and_becomes_main(self, client, auth_headers, project, lookup):
        response = link(client, auth_headers, project["id"], url=f"https://youtu.be/{ID}")
        assert response.status_code == 201, response.text
        video = response.json()
        assert video["video_id"] == ID and video["is_main"] is True and video["kind"] == "main"
        assert video["title"] == "Robot arm build"
        assert video["url"] == f"https://www.youtube.com/watch?v={ID}"
        assert lookup["looked_up"] == [ID]

    def test_short_link_is_a_short_and_second_video_is_not_main(self, client, auth_headers, project, lookup):
        link(client, auth_headers, project["id"], url=ID)
        short = link(client, auth_headers, project["id"], url="https://www.youtube.com/shorts/abcdefghijk").json()
        assert short["kind"] == "short" and short["is_main"] is False
        assert short["url"] == "https://www.youtube.com/shorts/abcdefghijk"

    def test_typed_details_win_and_failed_lookup_leaves_blanks(self, client, auth_headers, project, lookup):
        lookup["details"] = VideoDetails()
        video = link(client, auth_headers, project["id"], url=ID).json()
        assert video["title"] is None
        typed = link(client, auth_headers, project["id"], url="abcdefghijk", title="Typed",
                     duration_seconds=90).json()
        assert typed["title"] == "Typed" and typed["duration_seconds"] == 90

    def test_bad_link_and_duplicate(self, client, auth_headers, project, lookup):
        bad = link(client, auth_headers, project["id"], url="https://vimeo.com/1")
        assert bad.status_code == 422 and "isn't a YouTube video link" in bad.json()["detail"]
        link(client, auth_headers, project["id"], url=ID)
        again = link(client, auth_headers, project["id"], url=f"https://youtu.be/{ID}")
        assert again.status_code == 409

    def test_thumbnail_must_be_https(self, client, auth_headers, project, lookup):
        response = link(client, auth_headers, project["id"], url=ID, thumbnail_url="javascript:alert(1)")
        assert response.status_code == 422

    def test_list_main_first_update_and_unlink(self, client, auth_headers, project, lookup):
        first = link(client, auth_headers, project["id"], url=ID).json()
        second = link(client, auth_headers, project["id"], url="abcdefghijk").json()
        base = f"/api/storyboards/{project['id']}/videos"

        made_main = client.put(f"{base}/{second['id']}", headers=auth_headers,
                               json={"is_main": True, "title": "Renamed", "kind": "live"}).json()
        assert made_main["is_main"] and made_main["title"] == "Renamed" and made_main["kind"] == "live"
        listed = client.get(base, headers=auth_headers).json()["videos"]
        assert [v["id"] for v in listed] == [second["id"], first["id"]]
        assert listed[1]["is_main"] is False

        cleared = client.put(f"{base}/{second['id']}", headers=auth_headers, json={"title": None, "is_main": False})
        assert cleared.json()["title"] is None and cleared.json()["is_main"] is False

        assert client.delete(f"{base}/{first['id']}", headers=auth_headers).status_code == 204
        assert client.delete(f"{base}/{first['id']}", headers=auth_headers).status_code == 404
        assert [v["id"] for v in client.get(base, headers=auth_headers).json()["videos"]] == [second["id"]]

    def test_viewers_see_but_cannot_link(self, client, auth_headers, premium_auth_headers, premium_user,
                                         project, lookup):
        from app.models import StoryboardCollaborator, CollaborationRole
        from tests.conftest import TestingSessionLocal
        db = TestingSessionLocal()
        db.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        db.close()
        link(client, auth_headers, project["id"], url=ID)
        assert len(client.get(f"/api/storyboards/{project['id']}/videos", headers=premium_auth_headers)
                   .json()["videos"]) == 1
        assert link(client, premium_auth_headers, project["id"], url="abcdefghijk").status_code == 403

    def test_strangers_cannot_see(self, client, premium_auth_headers, project):
        assert client.get(f"/api/storyboards/{project['id']}/videos",
                          headers=premium_auth_headers).status_code == 403

    def test_project_list_has_main_video(self, client, auth_headers, project, lookup):
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert listed[0]["main_video"] is None
        link(client, auth_headers, project["id"], url=ID)
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert listed[0]["main_video"]["title"] == "Robot arm build"
        assert listed[0]["main_video"]["url"].endswith(ID)

    def test_deleting_project_deletes_links(self, client, auth_headers, project, lookup, db):
        from app.models import PublishedVideo
        link(client, auth_headers, project["id"], url=ID)
        client.delete(f"/api/storyboards/{project['id']}", headers=auth_headers)
        assert db.query(PublishedVideo).count() == 0


class TestMcpTools:
    def test_link_and_list(self, token, client, auth_headers, lookup):  # noqa: F811
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pico"}).json()
        linked = call(token, "link_video", storyboard_id=project["id"], url=f"https://youtu.be/{ID}", title="Pico")
        assert linked["title"] == "Pico" and linked["is_main"]
        assert [v["video_id"] for v in call(token, "list_videos", storyboard_id=project["id"])["videos"]] == [ID]
