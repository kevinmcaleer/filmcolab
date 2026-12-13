"""
Workflow stages on a project and the stage log (issue #197), and the board page.
"""
import pytest

from app.api.storyboard_schemas import STAGES
from app.models import CollaborationRole, ProjectStageChange, StoryboardCollaborator


def create(client, headers, **fields):
    response = client.post("/api/storyboards", headers=headers, json={"title": "Robot", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def move(client, headers, project_id, stage):
    return client.put(f"/api/storyboards/{project_id}/stage", headers=headers, json={"stage": stage})


def share(db, project_id, user, role):
    db.add(StoryboardCollaborator(storyboard_id=project_id, user_id=user.id, role=role))
    db.commit()


class TestStages:
    def test_eight_stages_in_order(self):
        assert STAGES == ("develop", "script", "storyboard", "build", "rehearse", "shoot", "edit", "publish", "learn")

    def test_new_project_starts_in_script_and_is_logged(self, client, auth_headers):
        project = create(client, auth_headers)
        assert project["stage"] == "script"
        changes = client.get(f"/api/storyboards/{project['id']}/stage-history", headers=auth_headers).json()["changes"]
        assert [(c["from_stage"], c["to_stage"]) for c in changes] == [(None, "script")]

    def test_create_in_a_stage(self, client, auth_headers):
        assert create(client, auth_headers, stage="develop")["stage"] == "develop"

    def test_move_logs_who_and_when(self, client, auth_headers, test_user):
        project = create(client, auth_headers)
        moved = move(client, auth_headers, project["id"], "shoot")
        assert moved.status_code == 200 and moved.json()["stage"] == "shoot"
        move(client, auth_headers, project["id"], "edit")
        changes = client.get(f"/api/storyboards/{project['id']}/stage-history", headers=auth_headers).json()["changes"]
        assert [(c["from_stage"], c["to_stage"]) for c in changes] == [
            (None, "script"), ("script", "shoot"), ("shoot", "edit")]
        assert all(c["changed_by"] == test_user.id and c["changed_at"] for c in changes)

    def test_moving_to_the_same_stage_logs_nothing(self, client, auth_headers, db):
        project = create(client, auth_headers)
        move(client, auth_headers, project["id"], "script")
        assert db.query(ProjectStageChange).count() == 1

    def test_unknown_stage_refused(self, client, auth_headers):
        project = create(client, auth_headers)
        assert move(client, auth_headers, project["id"], "filming").status_code == 422

    def test_editor_moves_viewer_cannot(self, client, db, auth_headers, premium_user, premium_auth_headers,
                                        pro_user, pro_auth_headers):
        project = create(client, auth_headers)
        share(db, project["id"], premium_user, CollaborationRole.EDITOR)
        share(db, project["id"], pro_user, CollaborationRole.VIEWER)
        moved = move(client, premium_auth_headers, project["id"], "rehearse")
        assert moved.status_code == 200 and moved.json()["role"] == "editor"
        assert move(client, pro_auth_headers, project["id"], "edit").status_code == 403
        assert client.get(f"/api/storyboards/{project['id']}/stage-history",
                          headers=pro_auth_headers).status_code == 200

    def test_strangers_cannot_read_history(self, client, auth_headers, premium_auth_headers):
        project = create(client, auth_headers)
        assert client.get(f"/api/storyboards/{project['id']}/stage-history",
                          headers=premium_auth_headers).status_code == 403

    def test_list_filters_by_stage(self, client, pro_auth_headers):
        first = create(client, pro_auth_headers)
        create(client, pro_auth_headers)
        move(client, pro_auth_headers, first["id"], "learn")
        listed = client.get("/api/storyboards?stage=learn", headers=pro_auth_headers).json()["storyboards"]
        assert [p["id"] for p in listed] == [first["id"]]

    def test_deleting_project_deletes_its_log(self, client, auth_headers, db):
        project = create(client, auth_headers)
        client.delete(f"/api/storyboards/{project['id']}", headers=auth_headers)
        assert db.query(ProjectStageChange).count() == 0


def test_workflow_page(client):
    html = client.get("/workflow").text
    assert "/js/workflow.js" in html and 'id="workflow-board"' in html
