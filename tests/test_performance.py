"""
Performance dashboard (issue #205): each project's main video with its
numbers, groups against the channel median, and the CSV export.
"""
from datetime import date, datetime, timezone

import pytest

from app.models import CollaborationRole, PublishedVideo, Storyboard, StoryboardCollaborator, VideoStat
from app.services import performance
from app.services.performance import VideoPerformance, length_band, summarise


def add_video(db, user, title, views_28d=None, *, fmt=None, series=None, tags=None, hook=None, length=None,
              main=True, ctr=None, published=datetime(2026, 10, 1, tzinfo=timezone.utc)):
    project = Storyboard(title=title, user_id=user.id, video_format=fmt, series=series, tags=tags,
                         hook_style=hook)
    db.add(project)
    db.flush()
    video = PublishedVideo(storyboard_id=project.id, video_id=f"{project.id:011d}", kind="main", is_main=main,
                           title=f"{title} video", duration_seconds=length, published_at=published)
    db.add(video)
    db.flush()
    if views_28d is not None:
        db.add(VideoStat(published_video_id=video.id, day=date(2026, 10, 8), views=views_28d // 4, source="csv"))
        db.add(VideoStat(published_video_id=video.id, day=date(2026, 10, 29), views=views_28d, ctr_percent=ctr,
                         source="csv"))
    db.commit()
    return project


def perf(title, value=None, **kwargs):
    base = dict(storyboard_id=1, project_title=title, video_id=1, video_title=None, thumbnail_url=None, url="u",
                video_format=None, series=None, tags=[], hook_style=None, length_seconds=None, published_at=None)
    base.update(kwargs)
    return VideoPerformance(**base, views_28d=value)


class TestSummaries:
    def test_length_bands(self):
        assert [length_band(s) for s in (None, 0, 299, 300, 599, 600, 1199, 1200, 5000)] == [
            None, None, "Under 5 min", "5 to 10 min", "5 to 10 min", "10 to 20 min", "10 to 20 min",
            "20 min and over", "20 min and over"]

    def test_groups_against_the_channel_median(self):
        videos = [perf(f"t{i}", 1000 * (i + 1), video_format="tutorial") for i in range(5)] + [
            perf("r1", 200, video_format="review"), perf("r2", None, video_format="review"), perf("x", 700)]
        channel, groups = summarise(videos, "format", "views_28d")
        assert channel == 2000  # median of 200, 700, 1000..5000
        by_name = {g.name: g for g in groups}
        assert [g.name for g in groups] == ["tutorial", "No format", "review"]
        assert (by_name["tutorial"].median, by_name["tutorial"].vs_channel, by_name["tutorial"].too_few) == (
            3000, 1.5, False)
        assert (by_name["review"].videos, by_name["review"].measured, by_name["review"].too_few) == (2, 1, True)

    def test_tags_put_a_video_in_each_group_and_nothing_measured_is_none(self):
        videos = [perf("a", tags=["pico", "robots"]), perf("b")]
        channel, groups = summarise(videos, "tag", "views_28d")
        assert channel is None
        assert sorted(g.name for g in groups) == ["No tags", "pico", "robots"]
        assert all(g.median is None and g.vs_channel is None for g in groups)

    @pytest.mark.parametrize("group, expected", [
        ("series", "Builds"), ("hook", "Question"), ("length", "10 to 20 min")])
    def test_other_groupings(self, group, expected):
        video = perf("a", 5, series="Builds", hook_style="Question", length_seconds=725)
        assert summarise([video], group, "views_28d")[1][0].name == expected


class TestPerformanceApi:
    def test_lists_main_videos_with_milestones(self, client, auth_headers, db, test_user):
        add_video(db, test_user, "Robot arm", 4000, fmt="tutorial", tags=["robots"], length=725, ctr=5.2)
        add_video(db, test_user, "Short one", 100, main=False)
        add_video(db, test_user, "No stats", published=None)
        body = client.get("/api/performance", headers=auth_headers).json()
        assert [v["project_title"] for v in body["videos"]] == ["Robot arm", "No stats"]
        arm = body["videos"][0]
        assert (arm["views_7d"], arm["views_28d"], arm["views_total"], arm["ctr_percent"]) == (1000, 4000, 4000, 5.2)
        assert arm["url"].startswith("https://www.youtube.com/watch?v=")
        assert body["channel_median"] == 4000 and body["min_group_size"] == 5
        assert {g["name"] for g in body["groups"]} == {"tutorial", "No format"}

    def test_group_and_metric_are_checked(self, client, auth_headers):
        assert client.get("/api/performance?group=colour", headers=auth_headers).status_code == 422
        assert client.get("/api/performance?metric=likes", headers=auth_headers).status_code == 422
        body = client.get("/api/performance?group=length&metric=ctr_percent", headers=auth_headers).json()
        assert body == {"group": "length", "metric": "ctr_percent", "channel_median": None, "min_group_size": 5,
                        "videos": [], "groups": []}

    def test_shared_projects_count_and_strangers_do_not(self, client, auth_headers, premium_auth_headers, db,
                                                        test_user, premium_user):
        shared = add_video(db, test_user, "Shared", 10)
        add_video(db, test_user, "Private", 20)
        db.add(StoryboardCollaborator(storyboard_id=shared.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        titles = [v["project_title"] for v in client.get("/api/performance", headers=premium_auth_headers).json()["videos"]]
        assert titles == ["Shared"]

    def test_csv_export(self, client, auth_headers, db, test_user):
        add_video(db, test_user, "Robot arm", 4000, fmt="tutorial", tags=["robots", "pico"])
        response = client.get("/api/performance/export.csv", headers=auth_headers)
        assert response.headers["content-type"].startswith("text/csv")
        assert "filmcolab_performance.csv" in response.headers["content-disposition"]
        lines = response.text.strip().splitlines()
        assert lines[0].startswith("project_title,video_title,url,video_format")
        assert lines[1].startswith("Robot arm,Robot arm video,")
        assert '"robots, pico"' in lines[1] and ",4000," in lines[1]

    def test_no_projects(self, db, test_user):
        assert performance.video_performance(db, test_user) == []

    def test_page(self, client):
        assert "Performance" in client.get("/performance").text
