"""
Channel learnings for agents (issue #206): built from the performance data
with sample sizes, editable by the user, and over MCP with a video's stats.
"""
from app.services.performance import build_learnings, learnings_text
from tests.test_mcp_server import call, call_error, token  # noqa: F401  (token is a fixture)
from tests.test_performance import add_video, perf
from tests.test_published_videos import ID, lookup  # noqa: F401  (fixture)


def five_videos():
    return [perf("Arm", 9000, video_format="build", hook_style="Result first", length_seconds=900),
            perf("Dog", 8000, video_format="build", hook_style="Result first", length_seconds=1300),
            perf("Servo", 3000, video_format="tutorial", hook_style="Question", length_seconds=420),
            perf("Stepper", 2000, video_format="tutorial", hook_style="Question", length_seconds=500),
            perf("Pico 2", 1000, video_format="review", length_seconds=380, video_title="Pico 2 first look"),
            perf("Unmeasured")]


class TestBuild:
    def test_enough_data_names_best_and_weakest_with_sample_sizes(self):
        data = build_learnings(five_videos())
        assert (data["published_videos"], data["measured_videos"], data["enough_data"]) == (6, 5, True)
        assert data["channel_median_views_28d"] == 3000
        assert [g["name"] for g in data["by_format"]] == ["build", "tutorial"]  # review has one video
        assert data["by_format"][0]["videos"] == 2
        assert [v["title"] for v in data["top_videos"]] == ["Arm", "Dog", "Servo"]
        text = learnings_text(data)
        assert "Format: best build (median 8,500 views, 2 videos), weakest tutorial (median 2,500 views, 2 videos)." in text
        assert "Hook style: best Result first" in text
        assert "- Arm: 9,000 views (build, hook: Result first)" in text
        assert "Not enough data" not in text
        assert data["drop_off_points"] is None and "Retention by scene" in text

    def test_too_few_videos_says_so_and_ranks_nothing(self):
        data = build_learnings(five_videos()[:2])
        text = learnings_text(data)
        assert data["enough_data"] is False
        assert "Not enough data yet: 2 of 2 published videos have views at 28 days" in text
        assert "Format:" not in text and "- Arm: 9,000 views" in text

    def test_no_videos(self):
        text = learnings_text(build_learnings([]))
        assert "0 of 0" in text and "Channel median" not in text and "Top videos" not in text


class TestApi:
    def test_generated_then_edited_then_reset(self, client, auth_headers, db, test_user):
        add_video(db, test_user, "Robot arm", 4000, fmt="build")
        url = "/api/performance/learnings"
        body = client.get(url, headers=auth_headers).json()
        assert body["edited"] is False and body["text"] == body["generated_text"]
        assert body["data"]["measured_videos"] == 1
        edited = client.put(url, headers=auth_headers, json={"text": "  Builds beat reviews. Lead with the result. "}).json()
        assert (edited["edited"], edited["text"]) == (True, "Builds beat reviews. Lead with the result.")
        assert edited["generated_text"].startswith("Channel learnings")
        assert client.put(url, headers=auth_headers, json={"text": "Again"}).json()["text"] == "Again"
        assert client.put(url, headers=auth_headers, json={"text": ""}).status_code == 422
        reset = client.delete(url, headers=auth_headers).json()
        assert reset["edited"] is False and reset["text"] == reset["generated_text"]


class TestMcp:
    def test_learnings_and_video_stats(self, token, client, auth_headers, lookup):  # noqa: F811
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pico"}).json()
        assert "no published main video" in call_error(token, "get_video_stats", storyboard_id=project["id"])
        video = call(token, "link_video", storyboard_id=project["id"], url=ID, title="Pico")
        client.put(f"/api/storyboards/{project['id']}/videos/{video['id']}/stats/2026-11-08", headers=auth_headers,
                   json={"views": 900})
        stats = call(token, "get_video_stats", storyboard_id=project["id"])
        assert stats["video"]["id"] == video["id"] and stats["days"][0]["views"] == 900
        assert stats["changes"] == []
        learnings = call(token, "get_channel_learnings")
        assert learnings["data"]["enough_data"] is False and "Not enough data" in learnings["text"]
