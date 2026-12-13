"""Ideas bank (issue #453)."""
from datetime import date

import pytest

from app.models import Idea, ProjectDocument, Storyboard
from app.services import ideas as bank


def add(client, headers, **fields):
    response = client.post("/api/ideas", json={"title": "An idea", **fields}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def listed(client, headers, **params):
    return client.get("/api/ideas", params=params, headers=headers).json()


class TestViewsAndSorting:
    def test_a_title_alone_makes_a_draft(self, client, auth_headers):
        idea = add(client, auth_headers, title="  Robotic egg-cup ")
        assert (idea["title"], idea["status"], idea["body"], idea["topics"], idea["starred"]) == \
            ("Robotic egg-cup", "draft", "", [], False)

    def test_views(self, client, auth_headers):
        add(client, auth_headers, title="Best open", rating=5, status="open")
        add(client, auth_headers, title="Best done", rating=5, status="done")
        add(client, auth_headers, title="Draft", rating=4)
        add(client, auth_headers, title="Dropped", status="dropped")
        add(client, auth_headers, title="Going", status="in_progress", rating=1)
        titles = lambda view: sorted(i["title"] for i in listed(client, auth_headers, view=view)["ideas"])
        assert titles("best") == ["Best open", "Draft"]
        assert titles("open") == ["Best open", "Going"]
        assert titles("drafts") == ["Draft"]
        assert titles("done") == ["Best done", "Dropped"]
        assert listed(client, auth_headers)["counts"] == {"best": 2, "open": 2, "drafts": 1, "done": 2, "all": 5}

    def test_sorting(self, client, auth_headers):
        add(client, auth_headers, title="Three high", rating=3, priority="high", rank=2, idea_date="2025-01-01")
        add(client, auth_headers, title="Five low", rating=5, priority="low", rank=3, idea_date="2024-01-01")
        add(client, auth_headers, title="Starred two", rating=2, starred=True, idea_date="2026-01-01")
        order = lambda sort: [i["title"] for i in listed(client, auth_headers, sort=sort)["ideas"]]
        assert order("rating") == ["Starred two", "Five low", "Three high"]
        assert order("priority") == ["Starred two", "Three high", "Five low"]
        assert order("date") == ["Starred two", "Three high", "Five low"]
        assert order("rank") == ["Three high", "Five low", "Starred two"]

    def test_filters_and_facets(self, client, auth_headers):
        add(client, auth_headers, title="Pico arm", topics=["#Robots", "robots", "MicroPython"], series="Builds")
        add(client, auth_headers, title="Pi tips", body="Faster boot", topics=["Raspberry Pi"])
        body = listed(client, auth_headers)
        assert body["topics"] == ["MicroPython", "Raspberry Pi", "Robots"] and body["series"] == ["Builds"]
        assert [i["title"] for i in listed(client, auth_headers, topic="robots")["ideas"]] == ["Pico arm"]
        assert [i["title"] for i in listed(client, auth_headers, series="builds")["ideas"]] == ["Pico arm"]
        assert [i["title"] for i in listed(client, auth_headers, q="boot faster")["ideas"]] == ["Pi tips"]

    def test_only_your_own(self, client, auth_headers, premium_auth_headers):
        idea = add(client, auth_headers)
        assert listed(client, premium_auth_headers)["ideas"] == []
        assert client.get(f"/api/ideas/{idea['id']}", headers=premium_auth_headers).status_code == 404
        assert client.put(f"/api/ideas/{idea['id']}", json={"title": "x"}, headers=premium_auth_headers).status_code == 404

    def test_service_helpers(self):
        idea = Idea(title="x", body="# Heading\n\nFirst para\nline two.\n\nSecond.", status="draft")
        assert bank.project_description(idea) == "First para line two."
        assert bank.project_description(Idea(title="x", body="")) is None
        assert bank.counts([]) == {view: 0 for view in bank.VIEWS}


class TestEditing:
    def test_update_keeps_what_is_left_out_and_null_clears(self, client, auth_headers):
        idea = add(client, auth_headers, rating=3, priority="high", topics=["A"], idea_date="2024-12-24")
        changed = client.put(f"/api/ideas/{idea['id']}", json={"rating": None, "body": None, "title": " ",
                                                               "status": None, "starred": True},
                             headers=auth_headers).json()
        assert (changed["rating"], changed["priority"], changed["topics"], changed["title"]) == (None, "high", ["A"], "An idea")
        assert changed["body"] == "" and changed["status"] == "draft" and changed["starred"] is True
        assert changed["idea_date"] == "2024-12-24"

    def test_rating_is_one_to_five(self, client, auth_headers):
        assert client.post("/api/ideas", json={"title": "x", "rating": 6}, headers=auth_headers).status_code == 422

    def test_delete(self, client, auth_headers):
        idea = add(client, auth_headers)
        assert client.delete(f"/api/ideas/{idea['id']}", headers=auth_headers).status_code == 204
        assert client.get(f"/api/ideas/{idea['id']}", headers=auth_headers).status_code == 404


class TestStartAProject:
    def test_carries_the_idea_over(self, client, auth_headers, db):
        idea = add(client, auth_headers, title="Pico W arm", body="A servo arm.\n\n## Parts\n- Pico W",
                   topics=["Robots"], series="Builds", pillar="Hero", audience="Makers", rating=5)
        result = client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers)
        assert result.status_code == 201
        sid = result.json()["storyboard_id"]
        project = client.get(f"/api/storyboards/{sid}", headers=auth_headers).json()
        assert (project["title"], project["stage"], project["series"], project["tags"], project["description"]) == \
            ("Pico W arm", "develop", "Builds", ["Robots"], "A servo arm.")
        note = db.query(ProjectDocument).filter_by(storyboard_id=sid).one()
        assert (note.kind, note.title) == ("note", "Idea") and "## Parts" in note.markdown
        direction = client.get(f"/api/storyboards/{sid}/direction", headers=auth_headers).json()["fields"]
        assert (direction["pillar"], direction["audience"]) == ("Hero", "Makers")
        linked = result.json()["idea"]
        assert linked["status"] == "in_progress" and linked["project_title"] == "Pico W arm"
        assert client.get(f"/api/storyboards/{sid}/idea", headers=auth_headers).json()["id"] == idea["id"]
        assert client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers).status_code == 409

    def test_a_bare_idea_makes_a_bare_project(self, client, auth_headers, db):
        idea = add(client, auth_headers, title="Bare")
        sid = client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers).json()["storyboard_id"]
        assert db.query(ProjectDocument).filter_by(storyboard_id=sid).count() == 0
        assert client.get(f"/api/storyboards/{sid}/direction", headers=auth_headers).json()["decisions"] == []

    def test_a_project_without_an_idea(self, client, auth_headers):
        sid = client.post("/api/storyboards", json={"title": "x"}, headers=auth_headers).json()["id"]
        assert client.get(f"/api/storyboards/{sid}/idea", headers=auth_headers).status_code == 404

    @pytest.mark.parametrize("finish", ["learn", "archive"])
    def test_finishing_the_project_marks_the_idea_done(self, client, auth_headers, finish):
        idea = add(client, auth_headers)
        sid = client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers).json()["storyboard_id"]
        client.put(f"/api/storyboards/{sid}/stage", json={"stage": "edit"}, headers=auth_headers)
        assert client.get(f"/api/ideas/{idea['id']}", headers=auth_headers).json()["status"] == "in_progress"
        if finish == "learn":
            client.put(f"/api/storyboards/{sid}/stage", json={"stage": "learn"}, headers=auth_headers)
        else:
            client.post(f"/api/storyboards/{sid}/archive", headers=auth_headers)
        assert client.get(f"/api/ideas/{idea['id']}", headers=auth_headers).json()["status"] == "done"

    def test_deleting_the_project_keeps_the_idea(self, client, auth_headers, db):
        idea = add(client, auth_headers)
        sid = client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers).json()["storyboard_id"]
        client.delete(f"/api/storyboards/{sid}", headers=auth_headers)
        db.expire_all()
        kept = db.query(Idea).get(idea["id"])
        assert kept is not None

    def test_the_plan_limit_still_applies(self, client, auth_headers, monkeypatch):
        from app.api import storyboards

        async def full(user, db):
            from fastapi import HTTPException
            raise HTTPException(status_code=403, detail="Your plan allows 1 project")
        monkeypatch.setattr(storyboards, "check_storyboard_limit", full)
        idea = add(client, auth_headers)
        assert client.post(f"/api/ideas/{idea['id']}/start", headers=auth_headers).status_code == 403
        assert client.get(f"/api/ideas/{idea['id']}", headers=auth_headers).json()["storyboard_id"] is None
