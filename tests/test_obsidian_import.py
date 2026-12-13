"""Import from Obsidian (issue #461), with made-up notes in the shapes a vault uses."""
import base64
import io
from datetime import date

import pytest
from PIL import Image

from app.models import CreativeDecision, CreativeDirection, Idea, ProjectDocument, Storyboard
from app.services import obsidian_notes as notes
from app.services.obsidian_import import productions_in, vault_files

STATUSES = ["Open", "🧠 Draft", "🔄 In Progress", "✅ Done", "idea", "done", "Paused", "Sleeping", "Duplicate",
            "developed"]


def idea_note(n: int) -> str:
    """Idea notes as they come: keys in either case, lists or strings, linked topics, quoted ranks."""
    status = STATUSES[n % len(STATUSES)]
    status_line = f"Status:\n  - {status}" if n % 2 else f"status: {status}"
    priority = ["High", "Medium", "Low", "normal"][n % 4]
    priority_line = f"priority:\n  - {priority}" if n % 3 else f"Priority: {priority}"
    date_line = f"date:\n  - 2025-0{1 + n % 9}-1{n % 10}" if n % 5 == 0 else f"date: 2025-0{1 + n % 9}-1{n % 10}"
    return (f"---\n{status_line}\n{priority_line}\nrating: {1 + n % 5}\nRank: \"{n}\"\nstarred: {str(n % 7 == 0).lower()}\n"
            f"topics:\n  - \"[[Robots]]\"\n  - \"[[Topic {n % 6}]]\"\n  - Trello\n{date_line}\npillar: Hub\n"
            f"audience: makers\ndifficulty: {['Low', 'Medium', 'High', 'beginner'][n % 4]}\nseries: \"[[Series {n % 3}]]\"\n"
            f"---\n# Idea {n}\n\nBuild a thing number {n}, with [[Links]].\n")


def note(path, text):
    return {"path": path, "text": text}


def picture(path, colour=(200, 40, 40)):
    out = io.BytesIO()
    Image.new("RGB", (40, 30), colour).save(out, "PNG")
    return {"path": path, "data": base64.b64encode(out.getvalue()).decode()}


DIRECTION = """---
tags:
  - creative-direction
series: "[[Desk Robots]]"
---
![[Nav - Desk Bot]]

---
# Creative Direction - Desk Bot

## Locked title
- **Working title:** "I Built a Desk Robot That Waves"
- **Approved A/B partner:** "The Robot That Says Hello"

Title shortlist:
1. "I Built a Desk Robot That Waves" — curiosity
2. "The Robot That Says Hello" — warmth

## Pillar & audience
- **Pillar:** Hub — part of the series
- **Primary audience:** makers who know MicroPython

## Tone
Warm, a bit silly, no hype.

## Mention caps & do-not-mention
- Mention the kit once.

## Chosen options
- **Hook:** Cold open on the wave
- **Thumbnail:** Robot mid-wave, big eyes

## Decision Log

| Date | Decision | Decided by | Downstream impact |
| --- | --- | --- | --- |
| 2025-03-01 | Shoot on the desk, not the bench | Kev | Shot list |
| 2025-03-02 | Use the servo kit | Kev | Build log |

## Open items
- Music?
"""


def production(prefix="Desk Bot"):
    return [
        note(f"{prefix}/00 Creative Direction - Desk Bot.md", DIRECTION),
        note(f"{prefix}/00 Dashboard - Desk Bot.md", "```dataview\nlist\n```\n"),
        note(f"{prefix}/01 Script - Desk Bot.md",
             "---\nseries: \"[[Desk Robots]]\"\ntopics:\n  - \"[[Robots]]\"\n  - MicroPython\n---\n![[Nav - Desk Bot]]\n\n---\n"
             "# Desk Bot\n\n## Intro\n\nHello, this robot waves.\n\n## Build\n\nFirst the servo.\n"),
        note(f"{prefix}/02 Shot List - Desk Bot.md", "![[Nav - Desk Bot]]\n\n- Wide of the desk\n"),
        note(f"{prefix}/04 Research - Desk Bot.md", "Servos draw current.\n\n![[wiring.png]]\n![[missing.png]]\n"),
        note(f"{prefix}/07 Brief - Desk Bot.md", "A robot that waves when you sit down.\n"),
        note(f"{prefix}/07 Brief - Desk Bot (old).md", "An older brief.\n"),
        note(f"{prefix}/12 Fact Check - Desk Bot.md",
             "| # | Claim | Line | Verdict | Source | Note |\n|---|---|---|---|---|---|\n| 1 | Servos | 3 | OK | x | |\n"),
        note(f"{prefix}/13 Impact Score - Desk Bot.md", "## VERDICT: SHIP\n## Overall: 73/100\n"),
        note(f"{prefix}/Nav - Desk Bot.md", "[[00 Dashboard - Desk Bot]]"),
        note(f"{prefix}/Ideas for a sequel.md", "Make it dance.\n"),
        picture(f"{prefix}/attachments/wiring.png"),
        {"path": f"{prefix}/model.stl", "data": base64.b64encode(b"solid").decode()},
        note(f"{prefix}/.obsidian/workspace.md", "settings"),
    ]


def post(client, headers, what, files, **extra):
    return client.post("/api/import/obsidian", json={"what": what, "files": files, **extra}, headers=headers)


class TestNotes:
    def test_front_matter_shapes(self):
        front, body = notes.split_front_matter(idea_note(1))
        assert notes.field(front, "status") == ["🧠 Draft"]
        assert notes.field(front, "rank") == "1"
        assert notes.as_list(notes.field(front, "topics")) == ["Robots", "Topic 1", "Trello"]
        assert body.startswith("# Idea 1")
        assert notes.split_front_matter("no front matter") == ({}, "no front matter")
        assert notes.split_front_matter("---\ntags: [a, b]\nempty:\n---\nx")[0] == {"tags": ["a", "b"], "empty": None}

    @pytest.mark.parametrize("word,status", [("Open", "open"), ("🧠 Draft", "draft"), ("🔄 In Progress", "in_progress"),
                                             ("✅ Done", "done"), ("Sleeping", "open"), ("Duplicate", "dropped"),
                                             (["developed"], "done"), (None, "draft"), ("", "draft")])
    def test_statuses(self, word, status):
        assert notes.idea_status(word)[0] == status

    def test_unknown_words_are_noted(self):
        assert notes.idea_status("Someday") == ("draft", 'status "Someday" read as Draft')
        assert notes.idea_priority("Mega") == (None, 'priority "Mega" left out')
        idea = notes.idea_from_note("x.md", "---\nrating: 9\n---\n")
        assert idea["rating"] is None and 'rating "9" left out' in idea["warnings"]

    def test_idea_from_note(self):
        idea = notes.idea_from_note("Ideas/Idea 7.md", idea_note(7))
        assert idea["title"] == "Idea 7"
        assert idea["body"] == "Build a thing number 7, with [[Links]].\n"
        assert (idea["status"], idea["priority"], idea["rating"], idea["rank"], idea["starred"]) == \
            ("open", "medium", 3, 7, True)
        assert idea["topics"] == ["Robots", "Topic 1"]
        assert (idea["series"], idea["pillar"], idea["idea_date"]) == ("Series 1", "Hub", date(2025, 8, 17))

    @pytest.mark.parametrize("name,kind,title", [
        ("00 Creative Direction - X.md", "creative_direction", "Creative Direction - X"),
        ("01 Script - X.md", "script", "Script - X"),
        ("01 - Script X.md", "script", "Script X"),
        ("02 Run Sheet - X.md", "shot_list", "Run Sheet - X"),
        ("03 Slides - X.md", "graphics", "Slides - X"),
        ("14 YouTube Description - X.md", "description", "YouTube Description - X"),
        ("05 Wiring diagram.md", "note", "Wiring diagram"),
        ("09.md", "hook", "09"),
        ("Nav - X.md", "skip", "Nav - X"),
        ("Sponsor email.md", "note", "Sponsor email"),
    ])
    def test_note_kinds(self, name, kind, title):
        assert notes.note_kind(name) == (kind, title)

    def test_creative_direction(self):
        parsed = notes.direction_from_note(DIRECTION)
        fields = parsed["fields"]
        assert fields["working_title"] == "I Built a Desk Robot That Waves"
        assert fields["ab_title"] == "The Robot That Says Hello"
        assert fields["title_shortlist"] == ["I Built a Desk Robot That Waves", "The Robot That Says Hello"]
        assert (fields["pillar"], fields["audience"]) == ("Hub", "makers who know MicroPython")
        assert fields["tone"] == "Warm, a bit silly, no hype."
        assert (fields["hook"], fields["thumbnail"]) == ("Cold open on the wave", "Robot mid-wave, big eyes")
        assert fields["notes"] == "- Music?"
        assert parsed["decisions"][0] == {"decision": "Shoot on the desk, not the bench", "why": "Shot list",
                                          "decided_by": "Kev", "date": date(2025, 3, 1)}

    def test_pictures(self):
        text = "![[a.png]] ![[b.JPG|300]] ![alt](img/c.webp) ![web](https://x/y.png)"
        assert notes.pictures_in(text) == ["a.png", "b.JPG", "img/c.webp"]
        assert notes.relink_pictures(text, {"a.png": "k1", "c.webp": "k3"}) == \
            "![a.png](fc-picture:k1) ![[b.JPG|300]] ![alt](fc-picture:k3) ![web](https://x/y.png)"


class TestIdeas:
    def test_a_batch_of_100_imports_without_hand_fixes(self, client, auth_headers, db):
        files = [note(f"Ideas/Idea {n}.md", idea_note(n)) for n in range(100)]
        preview = post(client, auth_headers, "ideas", files, dry_run=True).json()
        assert preview["counts"] == {"add": 100, "update": 0, "skip": 0} and preview["warnings"] == 0
        assert db.query(Idea).count() == 0
        done = post(client, auth_headers, "ideas", files).json()
        assert done["counts"]["add"] == 100
        listed = client.get("/api/ideas", headers=auth_headers).json()
        assert listed["counts"]["all"] == 100
        idea = db.query(Idea).filter(Idea.title == "Idea 3").one()
        assert (idea.status, idea.priority, idea.rank, idea.source_key) == \
            ("done", "medium", 3, "obsidian:ideas/idea 3.md")

    def test_importing_again_updates_or_skips(self, client, auth_headers, db):
        files = [note("Ideas/Robot.md", idea_note(1))]
        post(client, auth_headers, "ideas", files)
        files[0]["text"] = files[0]["text"].replace("rating: 2", "rating: 5")
        skipped = post(client, auth_headers, "ideas", files, on_existing="skip").json()
        assert skipped["counts"] == {"add": 0, "update": 0, "skip": 1}
        assert db.query(Idea).one().rating == 2
        assert post(client, auth_headers, "ideas", files).json()["counts"]["update"] == 1
        db.expire_all()
        assert db.query(Idea).one().rating == 5

    def test_a_quick_idea_with_the_same_title_is_filled_in(self, client, auth_headers, db):
        client.post("/api/ideas", json={"title": "robot"}, headers=auth_headers)
        post(client, auth_headers, "ideas", [note("Ideas/Robot.md", idea_note(4))])
        idea = db.query(Idea).one()
        assert (idea.title, idea.source_key) == ("Robot", "obsidian:ideas/robot.md")

    def test_a_started_idea_stays_in_progress(self, client, auth_headers, db):
        post(client, auth_headers, "ideas", [note("Ideas/Robot.md", idea_note(0))])
        idea = db.query(Idea).one()
        client.post(f"/api/ideas/{idea.id}/start", headers=auth_headers)
        post(client, auth_headers, "ideas", [note("Ideas/Robot.md", idea_note(0))])
        db.expire_all()
        assert db.query(Idea).one().status == "in_progress"

    def test_other_files_are_skipped_and_settings_left_out(self, client, auth_headers):
        files = [note("Ideas/A.md", "plain"), picture("Ideas/a.png"), note("Ideas/.obsidian/x.md", "x")]
        plan = post(client, auth_headers, "ideas", files, dry_run=True).json()
        assert [(i["path"], i["action"]) for i in plan["items"]] == [("Ideas/A.md", "add"), ("Ideas/a.png", "skip")]

    def test_nothing_to_import(self, client, auth_headers):
        assert post(client, auth_headers, "ideas", [note(".obsidian/a.md", "x")]).status_code == 422
        assert post(client, auth_headers, "ideas", [note("../a.md", "x")]).status_code == 422

    def test_too_many_files(self, client, auth_headers, monkeypatch):
        from app.services import obsidian_import
        monkeypatch.setattr(obsidian_import, "MAX_FILES", 2)
        assert post(client, auth_headers, "ideas", [note(f"{n}.md", "x") for n in range(3)]).status_code == 413

    def test_needs_sign_in(self, client):
        assert post(client, {}, "ideas", [note("a.md", "x")]).status_code in (401, 403)


@pytest.fixture
def stored(tmp_path):
    from app.services import media_storage
    storage = media_storage.LocalStorage(tmp_path / "store")
    media_storage.set_storage(storage)
    yield storage
    media_storage.set_storage(None)


class TestProductions:
    def test_preview_says_what_each_note_becomes(self, client, auth_headers, db):
        plan = post(client, auth_headers, "production", production(), dry_run=True).json()
        assert plan["counts"] == {"add": 1, "update": 0, "skip": 0}
        project = plan["projects"][0]
        assert (project["title"], project["action"]) == ("Desk Bot", "add")
        becomes = {item["path"].split("/")[-1]: item["becomes"] for item in project["items"]}
        assert becomes["01 Script - Desk Bot.md"] == "The script"
        assert becomes["00 Creative Direction - Desk Bot.md"] == "Creative direction and decision log"
        assert becomes["07 Brief - Desk Bot.md"] == "Brief"
        assert becomes["07 Brief - Desk Bot (old).md"] == "A note: Brief - Desk Bot (old)"
        assert becomes["Ideas for a sequel.md"] == "A note: Ideas for a sequel"
        assert becomes["Nav - Desk Bot.md"] == "Left out (navigation)"
        assert becomes["model.stl"] == "Left out (not a note or picture)"
        assert plan["warnings"] == 1  # missing.png
        assert db.query(Storyboard).count() == 0

    def test_one_production_folder_imports(self, client, auth_headers, db, stored):
        done = post(client, auth_headers, "production", production()).json()
        storyboard = db.query(Storyboard).one()
        assert (storyboard.title, storyboard.stage, storyboard.series) == ("Desk Bot", "script", "Desk Robots")
        assert storyboard.tags == ["Robots", "MicroPython"]
        assert done["projects"][0]["storyboard_id"] == storyboard.id
        assert "Hello, this robot waves." in storyboard.script_markdown
        assert "Nav - Desk Bot" not in storyboard.script_markdown
        direction = db.query(CreativeDirection).one()
        assert direction.working_title == "I Built a Desk Robot That Waves"
        assert "working_title" in direction.locked
        assert direction.pillar == "Hub"
        decisions = [row.decision for row in db.query(CreativeDecision).order_by(CreativeDecision.decided_at)]
        assert decisions == ["Shoot on the desk, not the bench", "Use the servo kit"]  # the note's own log only
        documents = {doc.title: doc for doc in db.query(ProjectDocument).all()}
        assert sorted(documents) == sorted([
            "Brief", "Brief - Desk Bot (old)", "Creative direction (from Obsidian)", "Dashboard",
            "Fact check", "Ideas for a sequel", "Impact score", "Research", "Shot list"])
        assert documents["Brief"].kind == "brief"
        assert documents["Shot list"].markdown == "- Wide of the desk\n"
        research = documents["Research"].markdown
        assert "fc-picture:pictures/" in research and "![[missing.png]]" in research
        key = research.split("fc-picture:")[1].split(")")[0]
        assert stored.local_path(key).exists()
        read = client.get(f"/api/storyboards/{storyboard.id}/documents/{documents['Research'].id}",
                          headers=auth_headers).json()
        assert read["pictures"][key].startswith(f"/api/pictures/{key}?e=")
        assert client.get(read["pictures"][key]).status_code == 200

    def test_importing_again_updates_without_repeating(self, client, auth_headers, db, stored):
        post(client, auth_headers, "production", production())
        files = production()
        files[5]["text"] = "A sharper brief.\n"
        again = post(client, auth_headers, "production", files).json()
        assert again["projects"][0]["action"] == "update"
        assert db.query(Storyboard).count() == 1
        assert db.query(CreativeDecision).filter(CreativeDecision.decision == "Use the servo kit").count() == 1
        brief = db.query(ProjectDocument).filter(ProjectDocument.kind == "brief").one()
        assert brief.markdown == "A sharper brief.\n" and len(brief.versions) == 1
        assert db.query(ProjectDocument).count() == 9

    def test_skip_leaves_an_existing_project(self, client, auth_headers, db, stored):
        post(client, auth_headers, "production", production())
        skipped = post(client, auth_headers, "production", production(), on_existing="skip").json()
        assert skipped["counts"] == {"add": 0, "update": 0, "skip": 1}

    def test_several_video_folders(self, client, auth_headers, db, stored):
        files = production("Production/Desk Bot") + [
            note("Production/Grove Car/01 Script - Grove Car.md", "Hello.\n"),
            note("Production/Grove Car/notes/Parts.md", "- wheels\n")]
        plan = post(client, auth_headers, "production", files, dry_run=True).json()
        assert [p["title"] for p in plan["projects"]] == ["Desk Bot", "Grove Car"]
        assert [i["becomes"] for i in plan["projects"][1]["items"]] == ["The script", "A note: Parts"]

    def test_a_folder_without_numbered_notes_is_one_video(self):
        files = vault_files([note("Loose Video/Plan.md", "x"), note("Loose Video/Shots.md", "y")])
        found = productions_in(files)
        assert [(p.title, len(p.notes)) for p in found] == [("Loose Video", 2)]
        assert productions_in(vault_files([note("Plan.md", "x")]))[0].title == "Imported video"

    def test_without_a_script_the_project_starts_in_develop(self, client, auth_headers, db, stored):
        post(client, auth_headers, "production", [note("Talk/07 Brief - Talk.md", "Brief.\n")])
        assert db.query(Storyboard).one().stage == "develop"

    def test_a_picture_that_is_not_a_picture_is_noted(self, client, auth_headers, db, stored):
        files = [note("V/04 Research - V.md", "![[bad.png]]\n"),
                 {"path": "V/bad.png", "data": base64.b64encode(b"nope").decode()}]
        done = post(client, auth_headers, "production", files).json()
        assert any("bad.png" in w for w in done["projects"][0]["warnings"])

    def test_the_project_limit_is_reported(self, client, auth_headers, db, stored, monkeypatch):
        from config.settings import settings
        monkeypatch.setattr(settings, "FREE_STORYBOARD_LIMIT", 0)
        done = post(client, auth_headers, "production", production()).json()
        assert done["projects"][0]["action"] == "failed"
        assert done["projects"][0]["warnings"]
