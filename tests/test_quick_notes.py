"""Quick notes (issue #456): jotted for the Build log or Script notes, placed in the script or ticked off."""
import pytest

from app.models import (CollaborationRole, ProjectDocument, QuickNote, Storyboard, StoryboardCollaborator, User)
from app.services import quick_notes as qn
from app.services.auth import get_password_hash

SCRIPT = ("## Cold open\n\n### Hook\n! TALKING HEAD\n@KEV\nThis rover has no camera.\n\n"
          "### The build\n! TOP DOWN\nIt runs at 150 megahertz.\n\n! CLOSE UP\nThe wires.\n")


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id, script_markdown=SCRIPT)
    db.add(storyboard)
    db.commit()
    return storyboard


def add(client, headers, sid, text, **extra):
    return client.post(f"/api/storyboards/{sid}/quick-notes", json={"text": text, **extra}, headers=headers)


class TestPlaces:
    def test_sections_and_shots_with_their_lines(self):
        found = qn.places(SCRIPT)
        assert [s["label"] for s in found["sections"]] == ["Cold open", "Hook", "The build"]
        assert found["sections"][1] == {"line": 2, "text": "### Hook", "label": "Hook"}
        assert [s["label"] for s in found["shots"]] == ["Hook: TALKING HEAD", "The build: TOP DOWN", "The build: CLOSE UP"]
        assert qn.places(None) == {"sections": [], "shots": []}

    def test_a_todo_goes_at_the_end_of_the_sections_first_shot(self):
        out = qn.insert_note(SCRIPT, "check the [pin] number", "todo", 7, "### The build")
        lines = out.split("\n")
        assert lines[10] == "[TODO check the (pin) number]" and lines[9] == "It runs at 150 megahertz."

    def test_a_todo_under_a_heading_with_no_shot_yet(self):
        out = qn.insert_note("## Outro\n\n## Next\n", "thank the sponsor", "todo", 0, "## Outro")
        assert out.split("\n")[1] == "[TODO thank the sponsor]"

    def test_a_shot_note_goes_at_the_end_of_the_shot(self):
        out = qn.insert_note(SCRIPT, "soldered for speed,\nexplain", "shot", 12, "! CLOSE UP")
        assert out.rstrip("\n").split("\n")[-1] == "// Note: soldered for speed, explain"

    def test_a_moved_line_is_found_by_its_text_and_a_gone_one_refused(self):
        out = qn.insert_note("Intro line\n" + SCRIPT, "x", "shot", 3, "! TALKING HEAD")
        assert "// Note: x" in out.split("! TOP DOWN")[0]
        with pytest.raises(qn.PlaceError):
            qn.insert_note(SCRIPT, "x", "shot", 3, "! DRONE")


class TestApi:
    def test_add_goes_into_the_document_once(self, client, auth_headers, project, db):
        first = add(client, auth_headers, project.id, "  show that the code\nis read only ", client_key="k1")
        assert first.status_code == 201 and first.json()["text"] == "show that the code is read only"
        again = add(client, auth_headers, project.id, "show that the code is read only", client_key="k1")
        assert again.status_code == 200 and again.json()["id"] == first.json()["id"]
        add(client, auth_headers, project.id, "soldered the wires", target="build_log")
        add(client, auth_headers, project.id, "measure the battery", target="build_log")
        docs = {d.kind: d.markdown for d in db.query(ProjectDocument).filter_by(storyboard_id=project.id)}
        assert docs["script_notes"] == "- show that the code is read only\n"
        assert docs["build_log"] == "- soldered the wires\n- measure the battery\n"
        assert add(client, auth_headers, project.id, "   ").status_code == 422

    def test_list_count_tick_and_delete(self, client, auth_headers, project):
        sid = project.id
        one = add(client, auth_headers, sid, "one").json()
        add(client, auth_headers, sid, "two")
        add(client, auth_headers, sid, "build", target="build_log")
        listed = client.get(f"/api/storyboards/{sid}/quick-notes", headers=auth_headers).json()
        assert [n["text"] for n in listed["notes"]] == ["build", "two", "one"] and listed["can_edit"] is True
        assert len(listed["places"]["shots"]) == 3
        assert client.get(f"/api/storyboards/{sid}/steps", headers=auth_headers).json()["notes_open"] == 2
        done = client.put(f"/api/storyboards/{sid}/quick-notes/{one['id']}", json={"status": "done"},
                          headers=auth_headers).json()
        assert done["status"] == "done" and done["closed_by"] == "testuser"
        assert client.get(f"/api/storyboards/{sid}/steps", headers=auth_headers).json()["notes_open"] == 1
        listed = client.get(f"/api/storyboards/{sid}/quick-notes", headers=auth_headers).json()
        assert listed["notes"][-1]["text"] == "one"
        reopened = client.put(f"/api/storyboards/{sid}/quick-notes/{one['id']}", json={"status": "open"},
                              headers=auth_headers).json()
        assert reopened["status"] == "open" and reopened["closed_at"] is None
        assert client.delete(f"/api/storyboards/{sid}/quick-notes/{one['id']}", headers=auth_headers).status_code == 204
        assert client.put(f"/api/storyboards/{sid}/quick-notes/{one['id']}", json={"status": "done"},
                          headers=auth_headers).status_code == 404

    def test_place_in_the_script(self, client, auth_headers, project, db):
        sid = project.id
        note = add(client, auth_headers, sid, "explain the wires").json()
        placed = client.post(f"/api/storyboards/{sid}/quick-notes/{note['id']}/place",
                             json={"placed_as": "shot", "line": 12, "text": "! CLOSE UP"}, headers=auth_headers)
        assert placed.status_code == 200
        assert placed.json()["notes"][0]["status"] == "placed" and placed.json()["notes"][0]["placed_at"] == "! CLOSE UP"
        db.refresh(project)
        assert "// Note: explain the wires" in project.script_markdown
        todo = add(client, auth_headers, sid, "check the clock speed").json()
        client.post(f"/api/storyboards/{sid}/quick-notes/{todo['id']}/place",
                    json={"placed_as": "todo", "line": 7, "text": "### The build"}, headers=auth_headers)
        db.refresh(project)
        assert "[TODO check the clock speed]" in project.script_markdown
        gone = add(client, auth_headers, sid, "x").json()
        refused = client.post(f"/api/storyboards/{sid}/quick-notes/{gone['id']}/place",
                              json={"placed_as": "shot", "line": 3, "text": "! DRONE"}, headers=auth_headers)
        assert refused.status_code == 409
        assert db.get(QuickNote, gone["id"]).status == "open"

    def test_viewers_read_only(self, client, auth_headers, project, db):
        viewer = User(email="v@example.com", username="viewer", hashed_password=get_password_hash("password123"),
                      is_active=True, is_verified=True)
        db.add(viewer)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=viewer.id, role=CollaborationRole.VIEWER))
        db.commit()
        login = client.post("/api/auth/login", json={"username": "viewer", "password": "password123"}).json()
        headers = {"Authorization": f"Bearer {login['access_token']}"}
        assert client.get(f"/api/storyboards/{project.id}/quick-notes", headers=headers).json()["can_edit"] is False
        assert add(client, headers, project.id, "x").status_code == 403
