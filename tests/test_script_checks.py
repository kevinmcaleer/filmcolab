"""Script checks (issue #457): findings on script lines, the impact score and the hold on Publish."""
import pytest

from app.models import CollaborationRole, ScriptFinding, Storyboard, StoryboardCollaborator, User
from app.services import script_checks as checks
from app.services.auth import get_password_hash

SCRIPT = ("### Hook\n! TALKING HEAD\nThis rover has **no camera**, yet it drew my whole room.\n\n"
          "### The build\n! TOP DOWN\nIt runs at 150 megahertz with 520 kilobytes of memory.\n")


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id, script_markdown=SCRIPT)
    db.add(storyboard)
    db.commit()
    return storyboard


@pytest.fixture
def token_headers(client, auth_headers):
    token = client.post("/api/auth/tokens", json={"name": "Claude pipeline"}, headers=auth_headers).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def post(client, headers, sid, kind, findings, **extra):
    return client.post(f"/api/storyboards/{sid}/findings", json={"kind": kind, "findings": findings, **extra},
                       headers=headers)


def steps(client, headers, sid):
    return client.get(f"/api/storyboards/{sid}/steps?include_hidden=true", headers=headers).json()


class TestPlacing:
    def test_exact_then_loose(self):
        assert checks.place("150 megahertz", SCRIPT) == (SCRIPT.index("150"), SCRIPT.index("150") + 13)
        start, end = checks.place("This rover has no camera,  yet", SCRIPT)
        assert SCRIPT[start:end] == "This rover has **no camera**, yet"
        assert checks.place("IT RUNS AT 150", SCRIPT) is not None
        assert checks.place("a line that is not there", SCRIPT) is None
        assert checks.place("", SCRIPT) is None and checks.place("x", "") is None
        assert checks.place("...", "no dots") is None


class TestNotes:
    def test_impact_score_note(self):
        note = ("# Impact Score\n\n## VERDICT: REVISE\n## Overall: 61/100\n\n| Dimension | Score | Weight | Note |\n"
                "|---|---|---|---|\n| **Hook** | 7/10 | 20% | Strong |\n| Clarity | 5 | 15 | Muddled middle |\n\nAfter.")
        assert checks.score_from_markdown(note) == {"verdict": "revise", "overall": 61, "dimensions": [
            {"name": "Hook", "score": 7.0, "weight": 20.0, "note": "Strong"},
            {"name": "Clarity", "score": 5.0, "weight": 15.0, "note": "Muddled middle"}]}
        assert checks.score_from_markdown("## Verdict — Ship") == {"verdict": "ship", "overall": None,
                                                                   "dimensions": []}
        assert checks.score_from_markdown("No verdict here") is None

    def test_fact_check_note(self):
        note = ("| # | Claim | Line | Verdict | Source | Note |\n|---|---|---|---|---|---|\n"
                "| 1 | \"150 megahertz\" | 7 | ✅ Verified | seeed | |\n"
                "| 2 | 520 kilobytes | 7 | ❌ Wrong | datasheet | It has 520 KB of SRAM |\n"
                "| 3 | | | | | |\n")
        assert checks.fact_checks_from_markdown(note) == [
            {"quote": "520 kilobytes", "verdict": "❌ Wrong", "source": "datasheet", "finding": "It has 520 KB of SRAM"}]
        assert checks.fact_checks_from_markdown("| a | b |\n|---|---|\n| 1 | 2 |") == []
        assert checks.fact_checks_from_markdown("no table") == []


class TestFindings:
    def test_post_list_and_count(self, client, auth_headers, token_headers, project):
        answer = post(client, token_headers, project.id, "review", [
            {"quote": "yet it drew my whole room", "finding": "Say how", "severity": "high",
             "suggestion": "yet it mapped my whole room by sound"},
            {"quote": "a line that was cut", "finding": "Lost"}])
        assert answer.status_code == 201
        body = answer.json()
        assert body["counts"] == {"open": 2, "review": 2, "fact_check": 0, "unplaced": 1, "closed": 0}
        first = body["findings"][0]
        assert (first["placed"], first["pass_number"], first["written_by"], first["written_source"]) == \
            (True, 1, "Claude pipeline", "assistant")
        assert SCRIPT[first["from"]:first["to"]] == "yet it drew my whole room"
        assert steps(client, auth_headers, project.id)["findings_open"] == 2

    def test_a_second_pass_closes_the_first(self, client, auth_headers, project, db):
        post(client, auth_headers, project.id, "fact_check", [{"quote": "150 megahertz", "finding": "Check"},
                                                              {"quote": "gone text", "finding": "Old"}])
        post(client, auth_headers, project.id, "review", [{"quote": "whole room", "finding": "Kept"}])
        body = post(client, auth_headers, project.id, "fact_check", [{"quote": "520 kilobytes", "finding": "New"}]).json()
        statuses = {f["finding"]: (f["status"], f["pass_number"]) for f in body["findings"]}
        assert statuses == {"New": ("open", 2), "Check": ("replaced", 1), "Old": ("fixed", 1), "Kept": ("open", 1)}
        kept = post(client, auth_headers, project.id, "review", [{"quote": "x", "finding": "More"}],
                    replace_earlier=False).json()
        assert kept["counts"]["review"] == 2

    def test_accept_fix_dismiss_and_reopen(self, client, auth_headers, project):
        fid = post(client, auth_headers, project.id, "review", [{"quote": "whole room", "finding": "x"}]) \
            .json()["findings"][0]["id"]
        change = lambda **body: client.put(f"/api/storyboards/{project.id}/findings/{fid}", json=body,
                                           headers=auth_headers)
        assert change(status="accepted").json()["status"] == "accepted"
        dismissed = change(status="dismissed", reason="  It is how I talk ").json()
        assert (dismissed["status"], dismissed["reason"], dismissed["closed_by"]) == \
            ("dismissed", "It is how I talk", "testuser")
        fixed = change(status="fixed", reason="ignored").json()
        assert (fixed["reason"], fixed["status"]) == (None, "fixed")
        reopened = change(status="open").json()
        assert (reopened["closed_by"], reopened["closed_at"]) == (None, None)
        assert client.put(f"/api/storyboards/{project.id}/findings/999", json={"status": "fixed"},
                          headers=auth_headers).status_code == 404

    def test_viewers_read_only(self, client, auth_headers, project, db):
        viewer = User(email="v@example.com", username="viewer", hashed_password=get_password_hash("password123"),
                      is_active=True, is_verified=True)
        db.add(viewer)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=viewer.id, role=CollaborationRole.VIEWER))
        db.commit()
        login = client.post("/api/auth/login", json={"username": "viewer", "password": "password123"}).json()
        headers = {"Authorization": f"Bearer {login['access_token']}"}
        assert client.get(f"/api/storyboards/{project.id}/checks", headers=headers).json()["can_edit"] is False
        assert post(client, headers, project.id, "review", [{"finding": "x"}]).status_code == 403


class TestImpactAndHold:
    def score(self, client, headers, sid, verdict, **extra):
        return client.put(f"/api/storyboards/{sid}/impact", json={"verdict": verdict, **extra}, headers=headers)

    def test_revise_holds_agent_publish_steps_until_ship(self, client, auth_headers, token_headers, project):
        sid = project.id
        made = self.score(client, token_headers, sid, "revise", overall=58,
                          dimensions=[{"name": "Hook", "score": 6, "weight": 20}]).json()
        assert made["holds_publish"] is True and made["dimensions"][0]["name"] == "Hook"
        listed = steps(client, auth_headers, sid)
        assert listed["publish_held"] is True
        blog = next(s for s in listed["steps"] if s["key"] == "blog_post")
        refused = client.put(f"/api/storyboards/{sid}/steps/{blog['id']}", json={"status": "done"},
                             headers=token_headers)
        assert refused.status_code == 409 and "revise" in refused.json()["detail"]
        doc = client.put(f"/api/storyboards/{sid}/documents/kind/newsletter", json={"markdown": "x"},
                         headers=token_headers)
        assert doc.status_code == 409
        # a person can still tick it, and an agent can still write a Develop document
        assert client.put(f"/api/storyboards/{sid}/steps/{blog['id']}", json={"status": "done"},
                          headers=auth_headers).status_code == 200
        assert client.put(f"/api/storyboards/{sid}/documents/kind/brief", json={"markdown": "x"},
                          headers=token_headers).status_code == 200
        self.score(client, token_headers, sid, "ship", overall=74)
        assert steps(client, auth_headers, sid)["publish_held"] is False
        checks_now = client.get(f"/api/storyboards/{sid}/checks", headers=auth_headers).json()
        assert checks_now["impact"]["verdict"] == "ship" and checks_now["impact_history"][0]["verdict"] == "revise"

    def test_only_a_person_lets_it_through(self, client, auth_headers, token_headers, project):
        sid = project.id
        assert client.post(f"/api/storyboards/{sid}/impact/clear", headers=auth_headers).status_code == 409
        self.score(client, token_headers, sid, "revise")
        assert client.post(f"/api/storyboards/{sid}/impact/clear", headers=token_headers).status_code == 403
        cleared = client.post(f"/api/storyboards/{sid}/impact/clear", headers=auth_headers).json()
        assert cleared["holds_publish"] is False and cleared["cleared_by"] == "testuser"
        assert client.put(f"/api/storyboards/{sid}/documents/kind/newsletter", json={"markdown": "x"},
                          headers=token_headers).status_code == 200

    def test_pipeline_notes_become_findings_and_a_score(self, client, token_headers, auth_headers, project, db):
        sid = project.id
        client.put(f"/api/storyboards/{sid}/documents/kind/fact_check", headers=token_headers, json={
            "markdown": "| Claim | Verdict | Note |\n|---|---|---|\n| 520 kilobytes | Wrong | It is 520 KB |\n"})
        client.put(f"/api/storyboards/{sid}/documents/kind/impact_score", headers=token_headers,
                   json={"markdown": "## VERDICT: REVISE\n## Overall: 55/100\n"})
        found = client.get(f"/api/storyboards/{sid}/checks", headers=auth_headers).json()
        assert [(f["kind"], f["quote"], f["placed"]) for f in found["findings"]] == \
            [("fact_check", "520 kilobytes", True)]
        assert (found["impact"]["verdict"], found["impact"]["overall"]) == ("revise", 55)
        # a person's edit to the document in the app doesn't make another pass
        doc_id = client.get(f"/api/storyboards/{sid}/documents/kind/fact_check", headers=auth_headers).json()["id"]
        client.put(f"/api/storyboards/{sid}/documents/{doc_id}", json={"markdown": "edited"}, headers=auth_headers)
        assert db.query(ScriptFinding).count() == 1
