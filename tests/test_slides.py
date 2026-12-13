"""A project's slides (epic #451, issue #445): slide markdown stored as typed, with versions."""
from datetime import datetime, timedelta, timezone

from fastapi import status

from app.models import ProjectStep, SlideDeck, SlideDeckVersion, Storyboard
from app.services import slide_decks
from app.services.script_versions import VERSION_GAP
from app.services.slide_decks import add_slides_step, count_slides, save_slides
from app.services.workflow_steps import ensure_project_steps

T0 = datetime(2026, 12, 13, 9, 0, tzinfo=timezone.utc)

DECK = """<!-- transition: wipe 0.75s -->
# Robot arms
## Build one on your desk

---

# Why robots?

- They're fun
  - Mostly

???
Keep this short.
"""


def project(db, user, video_format=None):
    sb = Storyboard(user_id=user.id, title="Demo", video_format=video_format)
    db.add(sb)
    db.commit()
    return sb


def versions(db, sb):
    deck = db.query(SlideDeck).filter(SlideDeck.storyboard_id == sb.id).one()
    return [v.markdown for v in db.query(SlideDeckVersion).filter(SlideDeckVersion.deck_id == deck.id)
            .order_by(SlideDeckVersion.created_at, SlideDeckVersion.id)]


def stages(db, sb):
    return [(s.key, s.stage) for s in db.query(ProjectStep).filter(ProjectStep.storyboard_id == sb.id)
            .order_by(ProjectStep.position)]


class TestCountSlides:
    def test_blocks_between_rules(self):
        assert count_slides(DECK) == 2
        assert count_slides("") == 0
        assert count_slides("---\n\n---\n# One\n---\n") == 1

    def test_a_rule_in_a_code_fence_is_not_a_new_slide(self):
        assert count_slides("# Code\n```\n---\n```\n") == 1


class TestSaveSlides:
    def test_the_first_save_makes_the_deck(self, db, test_user):
        sb = project(db, test_user)
        deck = save_slides(db, sb, DECK, test_user.id, now=T0)
        assert (deck.markdown, deck.saved_by) == (DECK, test_user.id)
        assert versions(db, sb) == []

    def test_saves_in_one_sitting_keep_the_deck_from_before_it(self, db, test_user):
        sb = project(db, test_user)
        save_slides(db, sb, "one", test_user.id, now=T0)
        save_slides(db, sb, "two", test_user.id, now=T0 + timedelta(minutes=1))
        save_slides(db, sb, "three", test_user.id, now=T0 + timedelta(minutes=2))
        assert versions(db, sb) == ["one"]
        save_slides(db, sb, "four", test_user.id, now=T0 + timedelta(minutes=1) + VERSION_GAP * 2)
        assert versions(db, sb) == ["one", "three"]

    def test_an_empty_deck_is_not_kept_as_a_version(self, db, test_user):
        sb = project(db, test_user)
        save_slides(db, sb, "", test_user.id, now=T0)
        save_slides(db, sb, "# One", test_user.id, now=T0 + VERSION_GAP * 2)
        assert versions(db, sb) == []

    def test_only_the_newest_are_kept(self, db, test_user, monkeypatch):
        monkeypatch.setattr(slide_decks, "VERSION_LIMIT", 2)
        sb = project(db, test_user)
        for i in range(5):
            save_slides(db, sb, f"v{i}", test_user.id, now=T0 + VERSION_GAP * 2 * i)
        assert versions(db, sb) == ["v2", "v3"]

    def test_keep_version_always_keeps_one(self, db, test_user):
        sb = project(db, test_user)
        save_slides(db, sb, "one", test_user.id, now=T0)
        save_slides(db, sb, "two", test_user.id, now=T0 + timedelta(minutes=1), keep_version=True)
        assert versions(db, sb) == ["one"]


class TestSlidesStep:
    def test_a_project_without_slides_has_no_slides_step(self, db, test_user):
        sb = project(db, test_user, "review")
        ensure_project_steps(sb, db)
        assert stages(db, sb) and "slides" not in [stage for _, stage in stages(db, sb)]

    def test_a_tutorial_has_the_step_from_the_start_after_the_storyboard(self, db, test_user):
        sb = project(db, test_user, "tutorial")
        ensure_project_steps(sb, db)
        keys = [key for key, _ in stages(db, sb)]
        assert keys.index("make_slides") == keys.index("check_shots") + 1
        # Then only Build steps (issue #460, hidden unless it is a build video) before the read-through
        between = stages(db, sb)[keys.index("make_slides") + 1:keys.index("read_through")]
        assert all(stage == "build" for _, stage in between)

    def test_the_first_save_adds_the_step_once(self, db, test_user):
        sb = project(db, test_user)
        ensure_project_steps(sb, db)
        save_slides(db, sb, "# One", test_user.id, now=T0)
        save_slides(db, sb, "# Two", test_user.id, now=T0 + VERSION_GAP * 2)
        assert [key for key, _ in stages(db, sb)].count("make_slides") == 1
        assert add_slides_step(db, sb) is None

    def test_steps_copied_after_the_deck_exists_include_it(self, db, test_user):
        sb = project(db, test_user)
        save_slides(db, sb, "# One", test_user.id, now=T0)
        ensure_project_steps(sb, db)
        assert ("make_slides", "slides") in stages(db, sb)


def url(sb_id, rest=""):
    return f"/api/storyboards/{sb_id}/slides{rest}"


class TestSlidesEndpoints:
    def new_project(self, client, headers):
        return client.post("/api/storyboards", headers=headers, json={"title": "Demo"}).json()["id"]

    def test_a_project_with_no_slides_reads_empty(self, client, auth_headers):
        sb = self.new_project(client, auth_headers)
        read = client.get(url(sb), headers=auth_headers).json()
        assert {k: read[k] for k in ("markdown", "slides", "saved_at", "saved_by", "exists", "pictures")} == {
            "markdown": "", "slides": 0, "saved_at": None, "saved_by": None, "exists": False, "pictures": {}}
        assert client.get(url(sb, "/versions"), headers=auth_headers).json() == []

    def test_write_then_read_as_typed(self, client, auth_headers):
        sb = self.new_project(client, auth_headers)
        written = client.put(url(sb), headers=auth_headers, json={"markdown": DECK})
        assert written.status_code == 200
        read = client.get(url(sb), headers=auth_headers).json()
        assert (read["markdown"], read["slides"], read["saved_by"], read["exists"]) == (DECK, 2, "testuser", True)

    def test_versions_list_read_and_restore(self, client, auth_headers, db, test_user):
        sb = self.new_project(client, auth_headers)
        storyboard = db.get(Storyboard, sb)
        save_slides(db, storyboard, "# First", test_user.id, now=T0)
        save_slides(db, storyboard, DECK, test_user.id, now=T0 + VERSION_GAP * 2)
        listed = client.get(url(sb, "/versions"), headers=auth_headers).json()
        assert [(v["author"], v["slides"]) for v in listed] == [("testuser", 1)]
        one = client.get(url(sb, f"/versions/{listed[0]['id']}"), headers=auth_headers).json()
        assert one["markdown"] == "# First"
        restored = client.post(url(sb, f"/versions/{listed[0]['id']}/restore"), headers=auth_headers).json()
        assert restored["markdown"] == "# First"
        assert len(client.get(url(sb, "/versions"), headers=auth_headers).json()) == 2

    def test_a_missing_version_is_not_found(self, client, auth_headers):
        sb = self.new_project(client, auth_headers)
        assert client.get(url(sb, "/versions/1"), headers=auth_headers).status_code == status.HTTP_404_NOT_FOUND
        client.put(url(sb), headers=auth_headers, json={"markdown": "# One"})
        assert client.post(url(sb, "/versions/999/restore"), headers=auth_headers).status_code == 404

    def test_needs_a_login_and_access(self, client, auth_headers, premium_auth_headers):
        sb = self.new_project(client, auth_headers)
        assert client.get(url(sb)).status_code == status.HTTP_401_UNAUTHORIZED
        assert client.get(url(sb), headers=premium_auth_headers).status_code == status.HTTP_403_FORBIDDEN
        assert client.put(url(sb), headers=premium_auth_headers, json={"markdown": "x"}).status_code == 403

    def test_the_slides_page_is_served(self, client):
        page = client.get("/storyboards/5/slides")
        assert page.status_code == 200 and 'data-page="slides"' in page.text

    def test_deleting_the_project_deletes_its_slides(self, client, auth_headers, db):
        sb = self.new_project(client, auth_headers)
        client.put(url(sb), headers=auth_headers, json={"markdown": "# One"})
        assert client.delete(f"/api/storyboards/{sb}", headers=auth_headers).status_code in (200, 204)
        assert db.query(SlideDeck).count() == 0
