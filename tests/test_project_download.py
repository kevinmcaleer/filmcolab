"""Download a project as a folder of notes (issue #462), read back by the Obsidian import (#461)."""
import base64
import io
import re
import zipfile

import pytest

from app.models import CreativeDecision, CreativeDirection, ProjectDocument, Storyboard, User
from app.services import project_download as pd
from app.services.auth import get_password_hash
from tests.test_obsidian_import import post, production


@pytest.fixture
def stored(tmp_path):
    from app.services import media_storage
    storage = media_storage.LocalStorage(tmp_path / "store")
    media_storage.set_storage(storage)
    yield storage
    media_storage.set_storage(None)


def unzip(data: bytes):
    archive = zipfile.ZipFile(io.BytesIO(data))
    return {name: archive.read(name) for name in archive.namelist()}


def as_vault(files):
    out = []
    for path, data in files.items():
        if path.endswith(".md"):
            out.append({"path": path, "text": data.decode("utf-8")})
        else:
            out.append({"path": path, "data": base64.b64encode(data).decode()})
    return out


def snapshot(db, storyboard):
    """What a round trip must keep: script, documents by kind or note title, direction, decisions, series, tags."""
    def plain(markdown):
        # Picture keys are new on import, and the import trims space around a note
        return re.sub(r"fc-picture:[\w/.-]+", "fc-picture:KEY", markdown or "").strip()
    documents = sorted((d.kind, d.title if d.kind == "note" else "", plain(d.markdown))
                       for d in db.query(ProjectDocument).filter_by(storyboard_id=storyboard.id))
    direction = db.query(CreativeDirection).filter_by(storyboard_id=storyboard.id).first()
    fields = {name: getattr(direction, name) for name in ("working_title", "ab_title", "title_shortlist", "pillar",
                                                         "audience", "tone", "mention_limits", "hook", "thumbnail", "notes")}
    decisions = [(d.decision, d.why, d.decided_by, d.decided_at.date())
                 for d in db.query(CreativeDecision).filter_by(storyboard_id=storyboard.id).order_by(CreativeDecision.id)]
    return {"script": storyboard.script_markdown, "documents": documents, "direction": fields,
            "decisions": decisions, "series": storyboard.series, "tags": storyboard.tags}


class TestNames:
    def test_safe_names(self):
        assert pd.safe_name('Grover: a "rover" / v2?') == "Grover a rover v2"
        assert pd.safe_name("   ") == "Untitled"


class TestDownload:
    def test_the_folder_has_the_vault_shape(self, client, auth_headers, db, test_user, stored):
        post(client, auth_headers, "production", production())
        sid = db.query(Storyboard).filter_by(title="Desk Bot").one().id
        response = client.get(f"/api/storyboards/{sid}/download/notes", headers=auth_headers)
        assert response.status_code == 200 and response.headers["content-type"] == "application/zip"
        assert 'filename="Desk Bot.zip"' in response.headers["content-disposition"]
        files = unzip(response.content)
        names = sorted(files)
        assert "Desk Bot/00 Creative Direction - Desk Bot.md" in names
        assert "Desk Bot/01 Script - Desk Bot.md" in names
        assert "Desk Bot/07 Brief - Desk Bot.md" in names and "Desk Bot/04 Research - Desk Bot.md" in names
        assert "Desk Bot/Ideas for a sequel.md" in names
        pictures = [n for n in names if n.startswith("Desk Bot/attachments/")]
        assert len(pictures) == 1
        research = files["Desk Bot/04 Research - Desk Bot.md"].decode()
        assert research.startswith("---\ntags:\n  - filmcolab\n  - research\nseries: \"[[Desk Robots]]\"\ntopics:\n")
        assert f"]({pictures[0].split('/', 1)[1]})" in research and "fc-picture:" not in research
        assert "![[missing.png]]" in research

    def test_a_round_trip_gives_an_equal_project(self, client, auth_headers, db, test_user, stored, monkeypatch):
        from config.settings import settings
        monkeypatch.setattr(settings, "FREE_STORYBOARD_LIMIT", 10)
        post(client, auth_headers, "production", production())
        original = db.query(Storyboard).filter_by(title="Desk Bot").one()
        sid = original.id
        client.post(f"/api/storyboards/{sid}/documents", json={"kind": "note", "title": "Kit list",
                                                                 "markdown": "- Servo\n- Pico"}, headers=auth_headers)
        client.post(f"/api/storyboards/{sid}/direction/decisions", json={"decision": "Film in | daylight",
                                                                         "why": "Warmer\nlight"}, headers=auth_headers)
        db.expire_all()
        before = snapshot(db, original)
        files = unzip(client.get(f"/api/storyboards/{sid}/download/notes", headers=auth_headers).content)

        # Renamed, so the import makes a new project from the folder rather than updating this one
        original.title = "Desk Bot (before)"
        db.commit()
        result = post(client, auth_headers, "production", as_vault(files)).json()
        assert result["counts"]["add"] == 1, result["projects"][0].get("warnings")
        assert result["projects"][0]["action"] == "add", result["projects"][0].get("warnings")
        copy = db.get(Storyboard, result["projects"][0]["storyboard_id"])
        after = snapshot(db, copy)
        # Pipes and line breaks can't live in a table cell
        before["decisions"][-1] = ("Film in / daylight", "Warmer light") + before["decisions"][-1][2:]
        assert after["script"] == before["script"]
        assert after["documents"] == before["documents"]
        assert after["direction"] == before["direction"]
        assert after["decisions"] == before["decisions"]
        assert (after["series"], after["tags"]) == (before["series"], before["tags"])

    def test_viewers_can_download_and_strangers_cannot(self, client, auth_headers, db, test_user):
        project = Storyboard(title="Plain", user_id=test_user.id, script_markdown="## Intro\n\nHello.\n")
        db.add(project)
        db.commit()
        files = unzip(client.get(f"/api/storyboards/{project.id}/download/notes", headers=auth_headers).content)
        assert sorted(files) == ["Plain/01 Script - Plain.md"]
        other = User(email="s@example.com", username="stranger", hashed_password=get_password_hash("password123"),
                     is_active=True, is_verified=True)
        db.add(other)
        db.commit()
        login = client.post("/api/auth/login", json={"username": "stranger", "password": "password123"}).json()
        assert client.get(f"/api/storyboards/{project.id}/download/notes",
                          headers={"Authorization": f"Bearer {login['access_token']}"}).status_code in (403, 404)
