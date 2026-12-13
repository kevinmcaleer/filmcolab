"""
Workflow steps (issue #198): the template, each project's copy of it, ticking
steps by hand, and the steps that complete themselves.
"""
import pytest

from app.models import (CollaborationRole, Cut, CutStatus, ProjectStep, PublishedVideo, ReviewLink,
                        StoryboardCollaborator, VideoNote, VideoNoteResolution)
from app.services import workflow_steps as wf

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

@KEV
Hello.
"""


@pytest.fixture
def project(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()


def steps(client, headers, project_id):
    response = client.get(f"/api/storyboards/{project_id}/steps", headers=headers)
    assert response.status_code == 200
    return response.json()


def step(client, headers, project_id, key):
    return next(s for s in steps(client, headers, project_id)["steps"] if s["key"] == key)


def share(db, project_id, user, role):
    db.add(StoryboardCollaborator(storyboard_id=project_id, user_id=user.id, role=role))
    db.commit()


class TestTemplate:
    def test_default_until_saved(self, client, auth_headers):
        template = client.get("/api/workflow-template", headers=auth_headers).json()
        assert template["is_default"] is True
        assert [s["key"] for s in template["steps"]] == [s["key"] for s in wf.DEFAULT_STEPS]
        assert {s["stage"] for s in template["steps"]} == {
            "develop", "script", "storyboard", "build", "rehearse", "shoot", "edit", "publish", "learn"}

    def test_rename_reorder_add_and_remove(self, client, auth_headers):
        body = {"steps": [
            {"key": "film", "name": "  Film   it all ", "stage": "shoot"},
            {"key": "finish_script", "name": "Polish the script", "stage": "script"},
            {"name": "Order parts", "stage": "develop"},
            {"name": "Order parts", "stage": "shoot", "kind": "agent"},
        ]}
        saved = client.put("/api/workflow-template", headers=auth_headers, json=body).json()
        assert saved["is_default"] is False
        assert [(s["key"], s["name"]) for s in saved["steps"]] == [
            ("film", "Film it all"), ("finish_script", "Polish the script"),
            ("order_parts", "Order parts"), ("order_parts_2", "Order parts")]
        # A kept key keeps what completes it and where it happens; a new step has neither
        assert saved["steps"][0]["auto"] == "all_shots_filmed" and saved["steps"][0]["page"] == "shoot"
        assert saved["steps"][2]["auto"] is None and saved["steps"][3]["kind"] == "agent"
        again = client.get("/api/workflow-template", headers=auth_headers).json()
        assert again["steps"] == saved["steps"]
        # Saving twice updates the same template
        client.put("/api/workflow-template", headers=auth_headers, json={"steps": body["steps"][:1]})
        assert len(client.get("/api/workflow-template", headers=auth_headers).json()["steps"]) == 1

    def test_a_repeated_key_becomes_a_new_step(self, client, auth_headers):
        body = {"steps": [{"key": "film", "name": "Film", "stage": "shoot"},
                          {"key": "film", "name": "Film again", "stage": "shoot"}]}
        keys = [s["key"] for s in client.put("/api/workflow-template", headers=auth_headers, json=body).json()["steps"]]
        assert keys == ["film", "film_again"]

    def test_reset_to_default(self, client, auth_headers):
        client.put("/api/workflow-template", headers=auth_headers,
                   json={"steps": [{"name": "Only step", "stage": "script"}]})
        reset = client.delete("/api/workflow-template", headers=auth_headers).json()
        assert reset["is_default"] is True
        assert client.get("/api/workflow-template", headers=auth_headers).json()["is_default"] is True

    @pytest.mark.parametrize("body", [
        {"steps": []},
        {"steps": [{"name": "   ", "stage": "script"}]},
        {"steps": [{"name": "X", "stage": "nowhere"}]},
        {"steps": [{"name": "X", "stage": "script", "kind": "robot"}]},
        {"steps": [{"name": "X", "stage": "script"}] * 61},
    ])
    def test_refuses_a_bad_template(self, client, auth_headers, body):
        assert client.put("/api/workflow-template", headers=auth_headers, json=body).status_code == 422

    def test_step_key(self):
        assert wf.step_key("Order the parts!", set()) == "order_the_parts"
        assert wf.step_key("***", set()) == "step"
        assert wf.step_key("Step", {"step", "step_2"}) == "step_3"


class TestProjectSteps:
    def test_a_new_project_gets_the_human_steps(self, client, auth_headers, project):
        listed = steps(client, auth_headers, project["id"])
        # Client review steps wait for a review link (issue #437)
        assert [s["key"] for s in listed["steps"]] == [
            s["key"] for s in wf.DEFAULT_STEPS if s["kind"] == "human" and s["stage"] != "build" and s["auto"] not in wf.CLIENT_EVENTS]
        assert listed["done"] == 0 and listed["total"] == len(listed["steps"])
        assert listed["agent_steps_hidden"] == sum(s["kind"] == "agent" for s in wf.DEFAULT_STEPS)
        assert all(s["status"] == "todo" for s in listed["steps"])

    def test_a_project_keeps_the_template_it_started_with(self, client, auth_headers, project):
        client.put("/api/workflow-template", headers=auth_headers,
                   json={"steps": [{"name": "Only step", "stage": "script"}]})
        assert len(steps(client, auth_headers, project["id"])["steps"]) > 1

    def test_new_template_applies_to_projects_made_after(self, client, pro_auth_headers):
        client.put("/api/workflow-template", headers=pro_auth_headers,
                   json={"steps": [{"name": "Only step", "stage": "script"}]})
        made = client.post("/api/storyboards", headers=pro_auth_headers, json={"title": "Later"}).json()
        assert [s["name"] for s in steps(client, pro_auth_headers, made["id"])["steps"]] == ["Only step"]

    def test_an_older_project_gets_steps_when_first_opened(self, client, db, auth_headers, project):
        db.query(ProjectStep).filter(ProjectStep.storyboard_id == project["id"]).delete()
        db.commit()
        assert steps(client, auth_headers, project["id"])["total"] > 0

    def test_tick_reopen_and_skip(self, client, auth_headers, test_user, project):
        target = step(client, auth_headers, project["id"], "finish_script")
        url = f"/api/storyboards/{project['id']}/steps/{target['id']}"
        done = client.put(url, headers=auth_headers, json={"status": "done", "note": " Final draft ",
                                                           "output_url": "/storyboards/1"}).json()
        assert done["status"] == "done" and done["done_by"] == test_user.username
        assert done["completed_at"] and done["note"] == "Final draft" and done["output_url"] == "/storyboards/1"
        assert steps(client, auth_headers, project["id"])["done"] == 1
        reopened = client.put(url, headers=auth_headers, json={"status": "todo"}).json()
        assert reopened["done_by"] is None and reopened["completed_at"] is None
        assert reopened["note"] == "Final draft"  # only the status changed
        running = client.put(url, headers=auth_headers, json={"status": "running"}).json()
        assert running["started_at"] and running["done_by"] is None
        waiting = client.put(url, headers=auth_headers, json={"status": "waiting"}).json()
        assert waiting["started_at"] == running["started_at"]
        skipped = client.put(url, headers=auth_headers, json={"status": "skipped", "note": None}).json()
        assert skipped["status"] == "skipped" and skipped["done_by"] and skipped["note"] is None
        same = client.put(url, headers=auth_headers, json={"status": "skipped"}).json()
        assert same["completed_at"] == skipped["completed_at"]

    @pytest.mark.parametrize("link", ["http://example.com", "//evil.example", "javascript:alert(1)"])
    def test_refuses_a_bad_link(self, client, auth_headers, project, link):
        target = step(client, auth_headers, project["id"], "edit")
        response = client.put(f"/api/storyboards/{project['id']}/steps/{target['id']}", headers=auth_headers,
                              json={"output_url": link})
        assert response.status_code == 422

    def test_unknown_step(self, client, auth_headers, project):
        response = client.put(f"/api/storyboards/{project['id']}/steps/99999", headers=auth_headers,
                              json={"status": "done"})
        assert response.status_code == 404

    def test_viewers_read_editors_tick(self, client, db, auth_headers, project, premium_user,
                                       premium_auth_headers, pro_user, pro_auth_headers):
        share(db, project["id"], premium_user, CollaborationRole.VIEWER)
        share(db, project["id"], pro_user, CollaborationRole.EDITOR)
        target = step(client, premium_auth_headers, project["id"], "edit")
        url = f"/api/storyboards/{project['id']}/steps/{target['id']}"
        assert client.put(url, headers=premium_auth_headers, json={"status": "done"}).status_code == 403
        assert client.put(url, headers=pro_auth_headers, json={"status": "done"}).json()["done_by"] == pro_user.username

    def test_strangers_see_nothing(self, client, project, pro_auth_headers):
        assert client.get(f"/api/storyboards/{project['id']}/steps", headers=pro_auth_headers).status_code == 403

    def test_agent_steps_show_once_an_agent_has_run(self, client, db, auth_headers, project):
        research = db.query(ProjectStep).filter(ProjectStep.storyboard_id == project["id"],
                                                ProjectStep.key == "research").one()
        research.status = "done"
        db.commit()
        listed = steps(client, auth_headers, project["id"])
        assert listed["agent_steps_hidden"] == 0
        assert listed["steps"][0]["key"] == "research" and listed["done"] == 1

    def test_the_list_counts_steps_for_the_board(self, client, auth_headers, project):
        target = step(client, auth_headers, project["id"], "finish_script")
        client.put(f"/api/storyboards/{project['id']}/steps/{target['id']}", headers=auth_headers,
                   json={"status": "done"})
        tile = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert tile["steps_done"] == 1 and tile["steps_total"] == steps(client, auth_headers, project["id"])["total"]


class TestStepsThatCompleteThemselves:
    def test_all_shots_filmed(self, client, auth_headers, project):
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
        assert step(client, auth_headers, project["id"], "film")["status"] == "todo"
        scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
        shot = scenes[0]["shots"][0]
        client.put(f"/api/storyboards/{project['id']}/cards/{shot['id']}", headers=auth_headers,
                   json={"shot_status": "filmed"})
        film = step(client, auth_headers, project["id"], "film")
        assert film["status"] == "done" and film["done_by"] == "FilmColab"
        assert film["output_url"] == f"/storyboards/{project['id']}/shoot"

    def test_a_pickup_is_still_to_film_and_a_cut_shot_is_not(self, client, auth_headers, project):
        """Issue #385"""
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
        scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
        shot = scenes[0]["shots"][0]
        url = f"/api/storyboards/{project['id']}/cards/{shot['id']}"
        client.put(url, headers=auth_headers, json={"shot_status": "pickup"})
        assert step(client, auth_headers, project["id"], "film")["status"] == "todo"
        client.put(url, headers=auth_headers, json={"shot_status": "cut"})
        assert step(client, auth_headers, project["id"], "film")["status"] == "done"

    def test_the_list_counts_filmed_shots_for_the_stage_bar(self, client, auth_headers, project):
        assert steps(client, auth_headers, project["id"])["shots_total"] == 0
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
        scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
        shots = [shot for scene in scenes for shot in scene["shots"]]
        client.put(f"/api/storyboards/{project['id']}/cards/{shots[0]['id']}", headers=auth_headers,
                   json={"shot_status": "filmed"})
        listed = steps(client, auth_headers, project["id"])
        assert listed["shots_total"] == len(shots) and listed["shots_filmed"] == 1

    def test_no_shots_is_not_all_filmed(self, client, auth_headers, project):
        assert step(client, auth_headers, project["id"], "film")["status"] == "todo"

    def test_video_linked(self, client, db, auth_headers, project):
        db.add(PublishedVideo(storyboard_id=project["id"], video_id="dQw4w9WgXcQ", kind="main", is_main=True))
        db.commit()
        upload = step(client, auth_headers, project["id"], "upload")
        assert upload["status"] == "done" and upload["output_url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

    def test_fcpxml_export(self, client, auth_headers, project):
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
        assert client.get(f"/api/export/storyboards/{project['id']}/fcpxml", headers=auth_headers).status_code == 200
        assert step(client, auth_headers, project["id"], "export_fcpxml")["status"] == "done"

    def test_a_viewers_export_does_not_count(self, client, db, auth_headers, project, premium_user,
                                             premium_auth_headers):
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
        share(db, project["id"], premium_user, CollaborationRole.VIEWER)
        assert client.get(f"/api/export/storyboards/{project['id']}/fcpxml",
                          headers=premium_auth_headers).status_code == 200
        assert step(client, auth_headers, project["id"], "export_fcpxml")["status"] == "todo"

    def test_teleprompter_read_through(self, client, auth_headers, project):
        response = client.post(f"/api/storyboards/{project['id']}/steps/read-through", headers=auth_headers)
        assert response.status_code == 204
        read = step(client, auth_headers, project["id"], "read_through")
        assert read["status"] == "done" and read["output_url"] == f"/storyboards/{project['id']}/teleprompter"

    def test_a_skipped_step_stays_skipped(self, client, auth_headers, project):
        read = step(client, auth_headers, project["id"], "read_through")
        client.put(f"/api/storyboards/{project['id']}/steps/{read['id']}", headers=auth_headers,
                   json={"status": "skipped"})
        client.post(f"/api/storyboards/{project['id']}/steps/read-through", headers=auth_headers)
        assert step(client, auth_headers, project["id"], "read_through")["status"] == "skipped"

    def test_viewers_cannot_report_a_read_through(self, client, db, project, premium_user, premium_auth_headers):
        share(db, project["id"], premium_user, CollaborationRole.VIEWER)
        response = client.post(f"/api/storyboards/{project['id']}/steps/read-through", headers=premium_auth_headers)
        assert response.status_code == 403


def test_actor_name_prefers_the_token_name(test_user):
    assert wf.actor_name(test_user) == test_user.username
    test_user.api_token_name = "Claude Code"
    assert wf.actor_name(test_user) == "Claude Code"


def test_include_hidden_lists_the_agent_steps(client, auth_headers, project):
    listed = client.get(f"/api/storyboards/{project['id']}/steps?include_hidden=true", headers=auth_headers).json()
    # Not a build video: its Build steps are left out (issue #460)
    client_steps = sum(s["auto"] in wf.CLIENT_EVENTS for s in wf.DEFAULT_STEPS if s["stage"] != "build")
    assert len(listed["steps"]) == sum(s["stage"] != "build" for s in wf.DEFAULT_STEPS) - client_steps
    assert listed["agent_steps_hidden"] == 0


def test_a_step_finished_with_a_token_is_credited_to_its_name(client, auth_headers, project):
    token = client.post("/api/auth/tokens", headers=auth_headers, json={"name": "Claude Code"}).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    target = step(client, headers, project["id"], "finish_script")
    done = client.put(f"/api/storyboards/{project['id']}/steps/{target['id']}", headers=headers,
                      json={"status": "done"}).json()
    assert done["done_by"] == "Claude Code"


class TestCutSteps:
    """Edit steps that a cut ticks (issue #437)"""

    def add_cut(self, db, project_id, status=CutStatus.READY):
        cut = Cut(storyboard_id=project_id, title="Rough cut", original_filename="rough.mov", status=status,
                  size_bytes=10, received_bytes=10)
        db.add(cut)
        db.commit()
        return cut

    def keys(self, client, headers, project_id):
        return [s["key"] for s in steps(client, headers, project_id)["steps"]]

    def test_an_uploaded_cut_ticks_the_edit_step_and_the_next_moves_on(self, client, auth_headers, project, db):
        edit = step(client, auth_headers, project["id"], "edit")
        assert edit["auto"] == "cut_uploaded" and edit["page"] == "edit" and edit["status"] == "todo"
        self.add_cut(db, project["id"], CutStatus.PROCESSING)
        assert step(client, auth_headers, project["id"], "edit")["status"] == "todo"
        cut = self.add_cut(db, project["id"])
        edit = step(client, auth_headers, project["id"], "edit")
        assert edit["status"] == "done" and edit["done_by"] == wf.AUTO_DONE_BY
        assert edit["output_url"] == f"/cuts/{cut.id}"

    def test_client_steps_join_after_a_review_link(self, client, auth_headers, project, db):
        assert "share_cut" not in self.keys(client, auth_headers, project["id"])
        cut = self.add_cut(db, project["id"])
        db.add(ReviewLink(cut_id=cut.id))
        db.commit()
        keys = self.keys(client, auth_headers, project["id"])
        assert keys[keys.index("edit") + 1:keys.index("edit") + 3] == ["share_cut", "review_notes"]
        assert keys.index("review_notes") < keys.index("upload")
        assert step(client, auth_headers, project["id"], "share_cut")["status"] == "done"
        assert step(client, auth_headers, project["id"], "review_notes")["status"] == "todo"

    def test_notes_done_when_every_thread_is_closed(self, client, auth_headers, project, db):
        cut = self.add_cut(db, project["id"])
        db.add(ReviewLink(cut_id=cut.id))
        note = VideoNote(cut_id=cut.id, start_frame=1, content="Trim", author_name="Sam")
        db.add(note)
        db.commit()
        assert step(client, auth_headers, project["id"], "review_notes")["status"] == "todo"
        note.resolution = VideoNoteResolution.DONE
        db.commit()
        assert step(client, auth_headers, project["id"], "review_notes")["status"] == "done"

    def test_an_older_project_keeps_its_ticks(self, client, auth_headers, project, db):
        """A project made before #437: its Edit step had no event and may be ticked already"""
        steps(client, auth_headers, project["id"])
        old = db.query(ProjectStep).filter(ProjectStep.storyboard_id == project["id"], ProjectStep.key == "edit").one()
        old.auto, old.page, old.name = None, "companion", "Edit the video"
        wf.set_step_status(old, "done", "kev")
        db.commit()
        edit = step(client, auth_headers, project["id"], "edit")
        assert edit["auto"] == "cut_uploaded" and edit["page"] == "edit"
        assert edit["status"] == "done" and edit["done_by"] == "kev" and edit["name"] == "Edit the video"

    def test_a_custom_template_without_cut_steps_gets_none(self, client, auth_headers, db):
        client.put("/api/workflow-template", headers=auth_headers,
                   json={"steps": [{"key": "film", "name": "Film", "stage": "shoot"}]})
        mine = client.post("/api/storyboards", headers=auth_headers, json={"title": "Mine"}).json()
        cut = self.add_cut(db, mine["id"])
        db.add(ReviewLink(cut_id=cut.id))
        db.commit()
        assert self.keys(client, auth_headers, mine["id"]) == ["film"]
