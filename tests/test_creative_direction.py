"""Creative direction and the decision log (issue #455)."""
import pytest

from app.models import CreativeDecision, CreativeDirection, Storyboard
from app.services import creative_direction as cd


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id)
    db.add(storyboard)
    db.commit()
    return storyboard


@pytest.fixture
def token_headers(client, auth_headers):
    token = client.post("/api/auth/tokens", json={"name": "Claude pipeline"}, headers=auth_headers).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def url(storyboard_id, rest=""):
    return f"/api/storyboards/{storyboard_id}/direction{rest}"


class TestService:
    def test_locking_a_title_logs_it(self, db, project):
        cd.change_direction(db, project, {"working_title": "Mapped the room"}, "kev", "person", lock=["working_title"])
        rows = db.query(CreativeDecision).all()
        assert [row.decision for row in rows] == ["Locked the working title: Mapped the room"]
        assert cd.locked_of(cd.direction_of(db, project)) == ["working_title"]

    def test_choosing_a_hook_logs_it_once(self, db, project):
        cd.change_direction(db, project, {"hook": "Open on the map"}, "kev", "person")
        cd.change_direction(db, project, {"hook": "Open on the map"}, "kev", "person")
        assert [row.decision for row in db.query(CreativeDecision)] == ["Chose the hook: Open on the map"]

    def test_an_assistant_cannot_change_a_locked_field(self, db, project):
        cd.change_direction(db, project, {"working_title": "A"}, "kev", "person", lock=["working_title"])
        with pytest.raises(cd.LockedField):
            cd.change_direction(db, project, {"working_title": "B"}, "bot", "assistant")
        assert cd.direction_of(db, project).working_title == "A"

    def test_an_assistant_may_send_a_locked_field_unchanged_and_fill_others(self, db, project):
        cd.change_direction(db, project, {"working_title": "A"}, "kev", "person", lock=["working_title"])
        cd.change_direction(db, project, {"working_title": "A", "audience": "Makers"}, "bot", "assistant")
        assert cd.direction_of(db, project).audience == "Makers"

    def test_only_people_lock_or_unlock(self, db, project):
        with pytest.raises(cd.PeopleOnly):
            cd.change_direction(db, project, {}, "bot", "assistant", lock=["hook"])
        cd.change_direction(db, project, {"hook": "x"}, "kev", "person", lock=["hook"])
        with pytest.raises(cd.PeopleOnly):
            cd.change_direction(db, project, {}, "bot", "agent", unlock=["hook"])
        cd.change_direction(db, project, {}, "kev", "person", unlock=["hook"])
        assert cd.locked_of(cd.direction_of(db, project)) == []
        assert db.query(CreativeDecision).order_by(CreativeDecision.id.desc()).first().decision == "Unlocked the hook"

    def test_agent_context_has_the_direction_first_with_channel_defaults(self, db, project, client, auth_headers):
        client.put("/api/channel-profile", json={"voice": "Plain", "pillars": ["Hero"], "audiences": ["Makers"]},
                   headers=auth_headers)
        cd.change_direction(db, project, {"working_title": "A"}, "kev", "person", lock=["working_title"])
        context = cd.agent_context(db, project)
        assert list(context)[0] == "creative_direction"
        direction = context["creative_direction"]
        assert (direction["working_title"], direction["pillar"], direction["audience"], direction["tone"]) == \
            ("A", "Hero", "Makers", "Plain")
        assert context["locked"] == ["working_title"]
        assert context["decisions"][0]["decision"].startswith("Locked the working title")

    def test_markdown_in_the_vault_shape(self, db, project):
        cd.change_direction(db, project, {"working_title": "A", "title_shortlist": ["A", "B|C"], "pillar": "Hero",
                                          "hook": "Map"}, "kev", "person", lock=["working_title"])
        cd.add_decision(db, project, "Snakie gets one segment", "Rover is the hero", "kev", "person")
        db.commit()
        db.refresh(project)
        text = cd.direction_markdown(project, cd.direction_of(db, project), project.creative_decisions)
        assert text.startswith("# Creative Direction — Grover")
        assert "- **Working title (locked):** A" in text and "2. B|C" in text
        assert "## Chosen options\n- **Hook:** Map" in text
        assert "| Snakie gets one segment | kev | Rover is the hero |" in text

    def test_markdown_of_an_empty_direction(self, db, project):
        text = cd.direction_markdown(project, None, [])
        assert "## Decision Log" in text and "Working title" not in text


class TestApi:
    def test_read_an_empty_direction(self, client, auth_headers, project):
        body = client.get(url(project.id), headers=auth_headers).json()
        assert body["fields"]["working_title"] is None and body["locked"] == [] and body["can_edit"] is True
        assert body["labels"]["ab_title"] == "A/B title" and body["decisions"] == []

    def test_update_lock_and_log(self, client, auth_headers, project):
        body = client.put(url(project.id), json={"working_title": "  Mapped  ", "title_shortlist": ["a", " ", "b"],
                                                 "lock": ["working_title"]}, headers=auth_headers).json()
        assert body["fields"]["working_title"] == "Mapped" and body["fields"]["title_shortlist"] == ["a", "b"]
        assert body["locked"] == ["working_title"] and len(body["decisions"]) == 1
        cleared = client.put(url(project.id), json={"ab_title": ""}, headers=auth_headers).json()
        assert cleared["fields"]["ab_title"] is None and cleared["fields"]["working_title"] == "Mapped"

    def test_an_assistant_is_refused_a_locked_field(self, client, auth_headers, token_headers, project):
        client.put(url(project.id), json={"working_title": "Mine", "lock": ["working_title"]}, headers=auth_headers)
        refused = client.put(url(project.id), json={"working_title": "Theirs"}, headers=token_headers)
        assert refused.status_code == 409 and "working title" in refused.json()["detail"]
        assert client.put(url(project.id), json={"unlock": ["working_title"]}, headers=token_headers).status_code == 403
        row = client.post(url(project.id, "/decisions"), json={"decision": "Use title B", "why": "Clearer"},
                          headers=token_headers)
        assert row.status_code == 201
        assert (row.json()["decided_by"], row.json()["source"]) == ("Claude pipeline", "assistant")

    def test_people_remove_decisions_and_assistants_do_not(self, client, auth_headers, token_headers, project):
        row = client.post(url(project.id, "/decisions"), json={"decision": "X"}, headers=auth_headers).json()
        assert client.delete(url(project.id, f"/decisions/{row['id']}"), headers=token_headers).status_code == 403
        assert client.delete(url(project.id, f"/decisions/{row['id']}"), headers=auth_headers).status_code == 204
        assert client.delete(url(project.id, f"/decisions/{row['id']}"), headers=auth_headers).status_code == 404

    def test_agent_context_and_markdown(self, client, auth_headers, project):
        client.put(url(project.id), json={"hook": "Map first"}, headers=auth_headers)
        context = client.get(url(project.id, "/context"), headers=auth_headers).json()
        assert context["creative_direction"]["hook"] == "Map first" and "Honour every locked field" in context["rule"]
        markdown = client.get(url(project.id, ".md"), headers=auth_headers)
        assert markdown.status_code == 200 and "Chose the hook: Map first" in markdown.text

    def test_channel_profile(self, client, auth_headers):
        assert client.get("/api/channel-profile", headers=auth_headers).json() == \
            {"voice": None, "pillars": [], "audiences": [], "notes": None}
        saved = client.put("/api/channel-profile", json={"pillars": ["Hero", " "], "voice": " Plain "},
                           headers=auth_headers).json()
        assert saved["pillars"] == ["Hero"] and saved["voice"] == "Plain"
        again = client.put("/api/channel-profile", json={"notes": "n"}, headers=auth_headers).json()
        assert again["pillars"] == ["Hero"] and again["notes"] == "n"

    def test_a_locked_title_shows_on_the_board(self, client, auth_headers, project):
        tile = lambda: client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        client.put(url(project.id), json={"working_title": "Mapped"}, headers=auth_headers)
        assert tile()["working_title"] is None
        client.put(url(project.id), json={"lock": ["working_title"]}, headers=auth_headers)
        assert tile()["working_title"] == "Mapped"

    def test_deleting_the_project_deletes_its_direction(self, client, auth_headers, project, db):
        client.put(url(project.id), json={"hook": "x"}, headers=auth_headers)
        client.delete(f"/api/storyboards/{project.id}", headers=auth_headers)
        assert db.query(CreativeDirection).count() == 0 and db.query(CreativeDecision).count() == 0
