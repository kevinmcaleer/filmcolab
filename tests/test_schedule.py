"""Content calendar and schedule (issue #459)."""
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models import CollaborationRole, Idea, ScheduleTemplate, Storyboard, StoryboardCollaborator, User
from app.services import schedule as sched
from app.services.auth import get_password_hash

PUBLISH = date(2026, 12, 18)


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id, target_publish_date=PUBLISH, stage="script")
    db.add(storyboard)
    db.commit()
    return storyboard


class TestDues:
    def test_two_week_rhythm(self):
        dues = sched.derived_dues(PUBLISH, sched.DEFAULT_STAGES)
        assert dues["develop"] == date(2026, 12, 6) and dues["script"] == date(2026, 12, 9)
        assert dues["publish"] == PUBLISH and sched.derived_dues(None, sched.DEFAULT_STAGES) == {}

    def test_late_is_the_projects_own_stage(self, project):
        dues = sched.effective_dues(project, sched.DEFAULT_STAGES)
        assert sched.late_stage(project, dues, today=date(2026, 12, 10)) == "script"
        assert sched.late_stage(project, dues, today=date(2026, 12, 9)) is None
        project.stage = "learn"
        assert sched.late_stage(project, dues, today=date(2027, 1, 1)) is None

    def test_moving_the_publish_date(self, project):
        sched.change_schedule(project, sched.DEFAULT_STAGES, publish_date=date(2026, 12, 25))
        assert project.stage_dues is None
        assert sched.effective_dues(project, sched.DEFAULT_STAGES)["script"] == date(2026, 12, 16)
        sched.change_schedule(project, sched.DEFAULT_STAGES, publish_date=date(2027, 1, 8), move_dues=False)
        assert project.stage_dues["script"] == "2026-12-16"
        assert sched.effective_dues(project, sched.DEFAULT_STAGES)["publish"] == date(2026, 12, 25)
        sched.change_schedule(project, sched.DEFAULT_STAGES, dues={"script": date(2026, 12, 20), "publish": None})
        dues = sched.effective_dues(project, sched.DEFAULT_STAGES)
        assert (dues["script"], dues["publish"]) == (date(2026, 12, 20), date(2027, 1, 8))
        project.stage_dues = {"script": "not a date", "nope": "2026-01-01"}
        assert sched.effective_dues(project, sched.DEFAULT_STAGES)["script"] == date(2026, 12, 30)


class TestApi:
    def test_template(self, client, auth_headers):
        template = client.get("/api/schedule-template", headers=auth_headers).json()
        assert template["stages"] == sched.DEFAULT_STAGES and template["cadence_days"] == 14 and template["is_default"]
        saved = client.put("/api/schedule-template", headers=auth_headers,
                           json={"stages": {"script": 5}, "cadence_days": 7}).json()
        assert saved["stages"]["script"] == 5 and saved["cadence_days"] == 7 and not saved["is_default"]
        assert client.put("/api/schedule-template", headers=auth_headers,
                          json={"stages": {"learn": 1}}).status_code == 422
        assert client.put("/api/schedule-template", headers=auth_headers,
                          json={"stages": {"script": -1}}).status_code == 422
        assert client.delete("/api/schedule-template", headers=auth_headers).json()["is_default"] is True

    def test_project_schedule(self, client, auth_headers, project):
        sid = project.id
        read = client.get(f"/api/storyboards/{sid}/schedule", headers=auth_headers).json()
        assert read["stage_dues"]["script"] == "2026-12-09" and read["fixed"] == []
        moved = client.put(f"/api/storyboards/{sid}/schedule", headers=auth_headers,
                           json={"publish_date": "2026-12-25", "move_dues": False}).json()
        assert moved["publish_date"] == "2026-12-25" and moved["stage_dues"]["script"] == "2026-12-09"
        lifted = client.put(f"/api/storyboards/{sid}/schedule", headers=auth_headers, json={
            "embargo_until": "2026-12-24T09:00:00Z", "embargo_note": " Publish the moment it lifts "}).json()
        assert lifted["embargo_note"] == "Publish the moment it lifts" and lifted["publish_date"] == "2026-12-25"
        assert client.put(f"/api/storyboards/{sid}/schedule", headers=auth_headers,
                          json={"stage_dues": {"learn": "2026-12-01"}}).status_code == 422

    def test_the_board_and_steps_know_the_dues(self, client, auth_headers, project, monkeypatch):
        sid = project.id
        listed = next(p for p in client.get("/api/storyboards", headers=auth_headers).json()["storyboards"] if p["id"] == sid)
        assert listed["stage_due"] == "2026-12-09"
        steps = client.get(f"/api/storyboards/{sid}/steps", headers=auth_headers).json()
        assert steps["stage_dues"]["edit"] == "2026-12-15"
        late = date.today() > date(2026, 12, 9)
        assert listed["stage_late"] is late and (steps["late_stage"] == "script") is late

    def test_calendar(self, client, auth_headers, project, db, test_user):
        other = Storyboard(title="Later", user_id=test_user.id, target_publish_date=date(2027, 3, 1))
        embargoed = Storyboard(title="Kit", user_id=test_user.id,
                               embargo_until=datetime(2026, 12, 21, 9, tzinfo=timezone.utc))
        idea = Idea(user_id=test_user.id, title="Pencilled", planned_date=date(2026, 12, 30))
        db.add_all([other, embargoed, idea])
        db.commit()
        cal = client.get("/api/calendar?start=2026-12-01&end=2027-01-31", headers=auth_headers).json()
        assert [p["title"] for p in cal["projects"]] == ["Grover", "Kit"]
        assert cal["projects"][0]["can_edit"] is True
        assert cal["ideas"][0]["title"] == "Pencilled"
        today = date.today()
        for slot in cal["empty_slots"]:
            assert date.fromisoformat(slot["end"]) >= min(today, date(2027, 1, 31))
            covered = [date.fromisoformat(slot["start"]) + timedelta(days=n) for n in range(14)]
            assert PUBLISH not in covered and date(2026, 12, 30) not in covered
        assert client.get("/api/calendar?start=2026-12-01&end=2026-11-01", headers=auth_headers).status_code == 422
        assert client.get("/api/calendar", headers=auth_headers).status_code == 200

    def test_slots(self, db, test_user):
        cal = sched.calendar(db, test_user.id, date(2026, 12, 1), date(2026, 12, 31), today=date(2026, 12, 1))
        assert [(s["start"], s["end"]) for s in cal["empty_slots"]] == [
            (date(2026, 11, 30), date(2026, 12, 13)), (date(2026, 12, 14), date(2026, 12, 27)),
            (date(2026, 12, 28), date(2026, 12, 31))]

    def test_a_viewer_sees_but_cannot_edit(self, client, db, project):
        viewer = User(email="v@example.com", username="viewer", hashed_password=get_password_hash("password123"),
                      is_active=True, is_verified=True)
        db.add(viewer)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=viewer.id, role=CollaborationRole.VIEWER))
        db.commit()
        login = client.post("/api/auth/login", json={"username": "viewer", "password": "password123"}).json()
        headers = {"Authorization": f"Bearer {login['access_token']}"}
        cal = client.get("/api/calendar?start=2026-12-01&end=2026-12-31", headers=headers).json()
        assert cal["projects"][0]["can_edit"] is False
        assert client.put(f"/api/storyboards/{project.id}/schedule", headers=headers,
                          json={"publish_date": "2026-12-30"}).status_code == 403

    def test_pencil_an_idea(self, client, auth_headers):
        idea = client.post("/api/ideas", json={"title": "Robot"}, headers=auth_headers).json()
        saved = client.put(f"/api/ideas/{idea['id']}", json={"planned_date": "2027-01-05"}, headers=auth_headers).json()
        assert saved["planned_date"] == "2027-01-05"


class TestFeed:
    def test_feed(self, client, auth_headers, project, db, test_user):
        project.embargo_until = datetime(2026, 12, 17, 9, tzinfo=timezone.utc)
        project.embargo_note = "Lifts at 9, publish then"
        db.add(Idea(user_id=test_user.id, title="Pencilled, again", planned_date=date(2027, 1, 5)))
        db.commit()
        url = client.get("/api/calendar/feed", headers=auth_headers).json()["url"]
        path = url[url.index("/calendar/"):]
        feed = client.get(path)
        assert feed.status_code == 200 and feed.headers["content-type"].startswith("text/calendar")
        text = feed.text
        assert "SUMMARY:Publish: Grover\r\n" in text and "DTSTART;VALUE=DATE:20261218" in text
        assert "SUMMARY:Script due: Grover" in text and "SUMMARY:Embargo lifts: Grover" in text
        assert "DESCRIPTION:Lifts at 9\\, publish then" in text and "SUMMARY:Idea: Pencilled\\, again" in text
        assert client.get("/api/calendar/feed", headers=auth_headers).json()["url"] == url
        new = client.post("/api/calendar/feed/reset", headers=auth_headers).json()["url"]
        assert new != url and client.get(path).status_code == 404
        assert client.get("/calendar/.ics").status_code == 404

    def test_page(self, client):
        assert client.get("/calendar").status_code == 200
