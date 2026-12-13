"""Versions of the script you can look at and restore (epic #303, issue #300)."""
from datetime import datetime, timedelta, timezone

from fastapi import status

from app.models import ScriptVersion, Storyboard, User
from app.services import script_versions
from app.services.script_versions import VERSION_GAP, save_script

T0 = datetime(2026, 12, 11, 9, 0, tzinfo=timezone.utc)


def project(db, user):
    sb = Storyboard(user_id=user.id, title="Demo")
    db.add(sb)
    db.commit()
    return sb


def versions(db, sb):
    return [v.markdown for v in db.query(ScriptVersion).filter(ScriptVersion.storyboard_id == sb.id)
            .order_by(ScriptVersion.created_at, ScriptVersion.id)]


class TestSaveScript:
    def test_the_first_save_keeps_no_version(self, db, test_user):
        sb = project(db, test_user)
        save_script(db, sb, "one", test_user.id, now=T0)
        assert versions(db, sb) == []
        assert (sb.script_markdown, sb.script_saved_by) == ("one", test_user.id)

    def test_saves_in_one_sitting_keep_the_script_from_before_it(self, db, test_user):
        sb = project(db, test_user)
        save_script(db, sb, "one", test_user.id, now=T0)
        save_script(db, sb, "two", test_user.id, now=T0 + timedelta(minutes=1))
        save_script(db, sb, "three", test_user.id, now=T0 + timedelta(minutes=2))
        assert versions(db, sb) == ["one"]
        save_script(db, sb, "four", test_user.id, now=T0 + timedelta(minutes=1) + VERSION_GAP * 2)
        assert versions(db, sb) == ["one", "three"]

    def test_an_unchanged_save_keeps_nothing(self, db, test_user):
        sb = project(db, test_user)
        save_script(db, sb, "one", test_user.id, now=T0)
        save_script(db, sb, "one", test_user.id, now=T0 + VERSION_GAP * 2)
        assert versions(db, sb) == []

    def test_a_version_is_credited_to_who_wrote_it(self, db, test_user):
        second_user = User(email="ana@example.com", username="ana", hashed_password="x")
        db.add(second_user)
        db.commit()
        sb = project(db, test_user)
        save_script(db, sb, "kev's", test_user.id, now=T0)
        save_script(db, sb, "ana's", second_user.id, now=T0 + timedelta(minutes=1))
        assert db.query(ScriptVersion).one().user_id == test_user.id

    def test_only_the_newest_are_kept(self, db, test_user, monkeypatch):
        monkeypatch.setattr(script_versions, "VERSION_LIMIT", 3)
        sb = project(db, test_user)
        for i in range(6):
            save_script(db, sb, f"v{i}", test_user.id, now=T0 + VERSION_GAP * 2 * i)
        assert versions(db, sb) == ["v2", "v3", "v4"]

    def test_keep_version_always_keeps_one(self, db, test_user):
        sb = project(db, test_user)
        save_script(db, sb, "one", test_user.id, now=T0)
        save_script(db, sb, "two", test_user.id, now=T0 + timedelta(minutes=1))
        save_script(db, sb, "three", test_user.id, now=T0 + timedelta(minutes=2), keep_version=True)
        assert versions(db, sb) == ["one", "two"]


def url(sb_id, rest=""):
    return f"/api/script/storyboards/{sb_id}/versions{rest}"


class TestVersionEndpoints:
    def setup_project(self, client, auth_headers, db):
        """A project saved twice: the first script is a version."""
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Demo"}).json()["id"]
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                   json={"markdown": "### A\n\n! WIDE\n\n// first\nHi\n"})
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                   json={"markdown": "### A\n\n! WIDE\n\nHello\n"})
        return sb

    def test_keep_version_keeps_the_script_even_just_after_the_last_version(self, client, auth_headers, db):
        # An import replaces the whole script: the one it replaces is always kept (issue #366)
        sb = self.setup_project(client, auth_headers, db)
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                   json={"markdown": "### B\n\n! WIDE\n\nTyped\n"})
        assert len(client.get(url(sb), headers=auth_headers).json()) == 1
        response = client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                              json={"markdown": "### C\n\n! WIDE\n\nImported\n", "keep_version": True})
        assert response.status_code == 200
        listed = client.get(url(sb), headers=auth_headers).json()
        assert len(listed) == 2
        newest = client.get(url(sb, f"/{listed[0]['id']}"), headers=auth_headers).json()
        assert newest["markdown"] == "### B\n\n! WIDE\n\nTyped\n"

    def test_list_and_read(self, client, auth_headers, db):
        sb = self.setup_project(client, auth_headers, db)
        listed = client.get(url(sb), headers=auth_headers).json()
        assert len(listed) == 1
        assert (listed[0]["author"], listed[0]["lines"]) == ("testuser", 6)
        one = client.get(url(sb, f"/{listed[0]['id']}"), headers=auth_headers).json()
        assert one["markdown"] == "### A\n\n! WIDE\n\n// first\nHi\n"

    def test_restore_puts_it_back_and_keeps_the_current_script(self, client, auth_headers, db):
        sb = self.setup_project(client, auth_headers, db)
        version_id = client.get(url(sb), headers=auth_headers).json()[0]["id"]
        response = client.post(url(sb, f"/{version_id}/restore"), headers=auth_headers)
        assert response.status_code == 200 and response.json()["updated"] == 1
        script = client.get(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers).json()["markdown"]
        assert script == "### A\n\n! WIDE\n\n// first\nHi\n"
        listed = client.get(url(sb), headers=auth_headers).json()
        assert len(listed) == 2
        kept = client.get(url(sb, f"/{listed[0]['id']}"), headers=auth_headers).json()["markdown"]
        assert kept == "### A\n\n! WIDE\n\nHello\n"

    def test_another_projects_version_is_not_found(self, client, auth_headers, db):
        sb = self.setup_project(client, auth_headers, db)
        version_id = client.get(url(sb), headers=auth_headers).json()[0]["id"]
        assert client.get(url(sb + 999, f"/{version_id}"), headers=auth_headers).status_code == status.HTTP_404_NOT_FOUND
        assert client.get(url(sb, "/99999"), headers=auth_headers).status_code == status.HTTP_404_NOT_FOUND

    def test_needs_a_login(self, client, auth_headers, db):
        sb = self.setup_project(client, auth_headers, db)
        assert client.get(url(sb)).status_code == status.HTTP_401_UNAUTHORIZED
