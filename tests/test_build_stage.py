"""The optional Build stage (issue #460)."""
from datetime import date

import pytest

from app.models import BuildItem, ProjectStep, Storyboard
from app.services import build_stage as build
from app.services import workflow_steps as wf


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Robot arm", user_id=test_user.id, video_format="build",
                            target_publish_date=date(2026, 12, 18))
    db.add(storyboard)
    db.commit()
    return storyboard


def steps(client, headers, sid):
    return client.get(f"/api/storyboards/{sid}/steps", headers=headers).json()


class TestHasStage:
    @pytest.mark.parametrize("choice,format_,has", [
        (None, "build", True), (None, "tutorial", False), (None, None, False),
        (False, "build", False), (True, "review", True),
    ])
    def test_choice_else_format(self, choice, format_, has):
        assert build.has_build_stage(Storyboard(build_stage=choice, video_format=format_)) is has


class TestSteps:
    def test_a_build_video_shows_the_build_steps_and_stage(self, client, auth_headers, project):
        listed = steps(client, auth_headers, project.id)
        assert listed["build_stage"] is True
        keys = [s["key"] for s in listed["steps"]]
        assert keys[keys.index("check_shots") + 1:keys.index("read_through")] == ["electronics", "print", "code", "wire_up", "test"]
        assert listed["stage_dues"]["build"] == "2026-12-11"

    def test_other_projects_look_as_before(self, client, auth_headers, project, db):
        project.video_format = "tutorial"
        db.commit()
        listed = steps(client, auth_headers, project.id)
        assert listed["build_stage"] is False and "build" not in {s["stage"] for s in listed["steps"]}
        # Eight steps, plus Make the slides, which a tutorial has (issue #445)
        assert listed["total"] == 9 and "build" not in listed["stage_dues"]
        tile = next(p for p in client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
                    if p["id"] == project.id)
        assert tile["steps_total"] == 9 and tile["has_build_stage"] is False

    def test_turning_it_on_later_adds_the_steps_before_rehearse(self, client, auth_headers, project, db):
        project.build_stage = False
        db.commit()
        assert steps(client, auth_headers, project.id)["total"] == 8
        updated = client.put(f"/api/storyboards/{project.id}", json={"build_stage": True}, headers=auth_headers).json()
        assert updated["build_stage"] is True and updated["has_build_stage"] is True
        # Steps made before the stage existed get them too
        db.query(ProjectStep).filter(ProjectStep.storyboard_id == project.id, ProjectStep.stage == "build").delete()
        db.commit()
        listed = steps(client, auth_headers, project.id)
        stages = [s["stage"] for s in listed["steps"]]
        assert stages.index("build") == stages.index("storyboard") + 1 and stages.count("build") == 5
        positions = [p for (p,) in db.query(ProjectStep.position).filter(ProjectStep.storyboard_id == project.id)
                     .order_by(ProjectStep.position)]
        assert len(positions) == len(set(positions))
        tile = client.get(f"/api/storyboards/{project.id}", headers=auth_headers).json()
        assert tile["has_build_stage"] is True

    def test_build_is_a_stage_a_project_can_be_in(self, client, auth_headers, project):
        moved = client.put(f"/api/storyboards/{project.id}/stage", json={"stage": "build"}, headers=auth_headers)
        assert moved.status_code == 200 and moved.json()["stage"] == "build"

    def test_default_template_has_the_build_steps(self):
        assert [s["key"] for s in build.build_steps()] == ["electronics", "print", "code", "wire_up", "test"]
        assert all(s["page"] == "build" for s in build.build_steps())
        assert "build" in wf.STEP_PAGES


class TestItems:
    def test_needed_and_nice_to_have(self, client, auth_headers, project, db):
        sid = project.id
        base = f"/api/storyboards/{sid}/build"
        assert client.get(base, headers=auth_headers).json() == {"items": [], "has_build_stage": True, "needed_left": 0,
                                                                  "can_edit": True}
        client.post(f"{base}/items", json={"text": "Bluetooth remote", "needed": False}, headers=auth_headers)
        answer = client.post(f"{base}/items", json={"text": "  The arm lifts\n a can "}, headers=auth_headers).json()
        assert [i["text"] for i in answer["items"]] == ["The arm lifts a can", "Bluetooth remote"]
        assert answer["needed_left"] == 1 and steps(client, auth_headers, sid)["build_needed_left"] == 1
        can = answer["items"][0]["id"]
        done = client.put(f"{base}/items/{can}", json={"done": True}, headers=auth_headers).json()
        assert done["needed_left"] == 0 and done["items"][0]["done"] is True
        remote = answer["items"][1]["id"]
        moved = client.put(f"{base}/items/{remote}", json={"needed": True, "text": "Remote"}, headers=auth_headers).json()
        assert moved["needed_left"] == 1 and {i["text"] for i in moved["items"] if i["needed"]} == {"The arm lifts a can", "Remote"}
        left = client.delete(f"{base}/items/{remote}", headers=auth_headers).json()
        assert len(left["items"]) == 1
        assert client.delete(f"{base}/items/{remote}", headers=auth_headers).status_code == 404
        assert client.post(f"{base}/items", json={"text": "   "}, headers=auth_headers).status_code == 422
        assert db.query(BuildItem).count() == 1
