"""
Format, series, tags, target length, hook style and publish date on a project
(issue #196): stored, validated, cleared, filtered and reachable over MCP.
"""
import pytest
from fastapi import status

from app.api.storyboard_schemas import MAX_TAGS, clean_tags
from tests.test_mcp_server import call, token  # noqa: F401  (token is a fixture)

ATTRIBUTES = {
    "video_format": "tutorial",
    "series": "MicroPython basics",
    "tags": ["micropython", "robots"],
    "target_seconds": 480,
    "hook_style": "Result first",
    "target_publish_date": "2026-12-20",
}


def create(client, headers, **fields):
    response = client.post("/api/storyboards", headers=headers, json={"title": "Robot", **fields})
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


class TestStoreAttributes:
    def test_new_project_has_none(self, client, auth_headers):
        project = create(client, auth_headers)
        assert all(project[field] is None for field in ATTRIBUTES)

    def test_create_with_attributes(self, client, auth_headers):
        project = create(client, auth_headers, **ATTRIBUTES)
        assert {field: project[field] for field in ATTRIBUTES} == ATTRIBUTES

    def test_update_sets_and_keeps_others(self, client, auth_headers):
        project = create(client, auth_headers, **ATTRIBUTES)
        updated = client.put(f"/api/storyboards/{project['id']}", headers=auth_headers,
                             json={"series": "Robots"}).json()
        assert updated["series"] == "Robots"
        assert updated["video_format"] == "tutorial" and updated["tags"] == ["micropython", "robots"]

    def test_null_and_blank_clear(self, client, auth_headers):
        project = create(client, auth_headers, **ATTRIBUTES)
        updated = client.put(f"/api/storyboards/{project['id']}", headers=auth_headers, json={
            "video_format": "", "series": "  ", "tags": [], "target_seconds": None,
            "hook_style": None, "target_publish_date": None,
        }).json()
        assert updated["video_format"] is None and updated["series"] is None
        assert updated["tags"] == [] and updated["target_seconds"] is None
        assert updated["hook_style"] is None and updated["target_publish_date"] is None

    @pytest.mark.parametrize("field, value", [
        ("video_format", "vlog"),
        ("target_seconds", 0),
        ("target_seconds", 36001),
        ("target_publish_date", "next week"),
        ("tags", [f"tag{n}" for n in range(MAX_TAGS + 1)]),
    ])
    def test_invalid_values_refused(self, client, auth_headers, field, value):
        project = create(client, auth_headers)
        response = client.put(f"/api/storyboards/{project['id']}", headers=auth_headers, json={field: value})
        assert response.status_code == 422

    def test_only_owner_edits(self, client, auth_headers, premium_auth_headers):
        project = create(client, auth_headers)
        response = client.put(f"/api/storyboards/{project['id']}", headers=premium_auth_headers,
                              json={"series": "Mine"})
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCleanTags:
    def test_trims_drops_blanks_and_repeats(self):
        assert clean_tags(["  Robots ", "", "robots", "Pico  W", "pico w"]) == ["Robots", "Pico W"]

    def test_long_tags_are_cut(self):
        assert clean_tags(["x" * 60]) == ["x" * 40]

    def test_none_stays_none(self):
        assert clean_tags(None) is None


class TestListFilters:
    def test_filter_by_format_and_series(self, client, pro_auth_headers):
        create(client, pro_auth_headers, video_format="tutorial", series="Pico")
        create(client, pro_auth_headers, video_format="review", series="Pico")
        create(client, pro_auth_headers, video_format="tutorial", series="Arduino")

        def titles(query):
            listed = client.get(f"/api/storyboards?{query}", headers=pro_auth_headers).json()["storyboards"]
            return sorted((sb["video_format"], sb["series"]) for sb in listed)

        assert titles("video_format=tutorial") == [("tutorial", "Arduino"), ("tutorial", "Pico")]
        assert titles("series=Pico") == [("review", "Pico"), ("tutorial", "Pico")]
        assert titles("video_format=tutorial&series=Pico") == [("tutorial", "Pico")]

    def test_list_returns_attributes(self, client, auth_headers):
        create(client, auth_headers, **ATTRIBUTES)
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert listed[0]["tags"] == ["micropython", "robots"]


class TestMcpTools:
    def test_create_and_update_with_attributes(self, token):  # noqa: F811
        created = call(token, "create_storyboard", title="Pico", video_format="build", series="Robots",
                       tags=["pico"], target_seconds=600, hook_style="Demo first",
                       target_publish_date="2027-01-05")
        assert created["video_format"] == "build" and created["target_publish_date"] == "2027-01-05"
        updated = call(token, "update_storyboard", storyboard_id=created["id"], tags=["pico", "servo"])
        assert updated["tags"] == ["pico", "servo"] and updated["series"] == "Robots"

    def test_list_by_format(self, token):  # noqa: F811
        call(token, "create_storyboard", title="Pico", video_format="build")
        assert [sb["title"] for sb in call(token, "list_storyboards", video_format="build")["storyboards"]] == ["Pico"]
        assert call(token, "list_storyboards", video_format="review")["storyboards"] == []
