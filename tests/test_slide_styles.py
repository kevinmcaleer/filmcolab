"""Slide styles (epic #451, issue #447): transitions and builds set once for a whole deck."""
from pykeynote import Presentation

from app.models import SlideDeck, SlideStyle
from app.services.keynote_export import build_keynote
from app.services.slide_styles import (FIRST_BUILTIN, PLAIN, WIPE_AND_FADE, deck_style, find_style,
                                       usable_by)

DECK = """# Robot arms
## Build one

---

# What you need

- A Pico
- Servos

![Logo](/static/img/icon-192.png)

---

<!-- transition: dissolve 2s -->
<!-- build: title, dissolve -->
# My own builds

- Kept as written
"""

MINE = {
    "transition": {"effect": "push", "duration": 0.5, "direction": "from right"},
    "title_build": {"effect": "move in", "duration": 0.4, "start": "on click", "delay": 0, "direction": "from top"},
    "subtitle_build": None,
    "body_build": {"effect": "dissolve", "duration": 0.5, "start": "after previous", "delay": 0.2,
                   "direction": "from left", "delivery": "all at once"},
    "image_build": None,
}


def no_pictures(src):
    if src.startswith("/static/"):
        from app.services.keynote_export import static_picture
        return static_picture(src)
    return None, "isn't here"


def deck_from(data, tmp_path):
    path = tmp_path / "d.key"
    path.write_bytes(data)
    return Presentation.open(path)


def builds(slide):
    return [(b.target if isinstance(b.target, str) else "image", b.effect, b.start, b.delay, b.direction, b.delivery)
            for b in slide.builds]


class TestApplying:
    def test_kevs_style(self, tmp_path):
        deck = deck_from(build_keynote(DECK, no_pictures, style=WIPE_AND_FADE).data, tmp_path)
        assert deck[0].transition.effect == "wipe" and deck[0].transition.duration == 0.75
        assert builds(deck[0]) == [("title", "wipe", "on click", 0.0, "from left", "All at Once"),
                                   ("subtitle", "wipe", "after previous", 0.1, "from left", "All at Once")]
        assert builds(deck[1]) == [("title", "wipe", "on click", 0.0, "from left", "All at Once"),
                                   ("body", "fade and move", "on click", 0.0, None, "By Paragraph"),
                                   ("image", "dissolve", "after previous", 0.0, None, "All at Once")]

    def test_a_slides_own_settings_win(self, tmp_path):
        deck = deck_from(build_keynote(DECK, no_pictures, style=WIPE_AND_FADE).data, tmp_path)
        assert (deck[2].transition.effect, deck[2].transition.duration) == ("dissolve", 2.0)
        assert builds(deck[2]) == [("title", "dissolve", "on click", 0.0, None, "All at Once")]

    def test_changing_the_style_changes_the_deck_not_the_slides(self, tmp_path):
        deck = deck_from(build_keynote(DECK, no_pictures, style=MINE).data, tmp_path)
        assert (deck[1].transition.effect, deck[1].transition.direction) == ("push", "from right")
        assert builds(deck[1]) == [("title", "move in", "on click", 0.0, "from top", "All at Once"),
                                   ("body", "dissolve", "after previous", 0.2, None, "All at Once")]

    def test_no_builds(self, tmp_path):
        deck = deck_from(build_keynote(DECK, no_pictures, style=PLAIN).data, tmp_path)
        assert builds(deck[1]) == [] and deck[1].transition.effect is None


class TestChoosing:
    def test_a_deck_uses_its_own_then_the_owners_default_then_the_first_builtin(self, db, test_user):
        style = SlideStyle(user_id=test_user.id, name="Mine", settings=MINE)
        db.add(style)
        db.commit()
        assert deck_style(db, None, test_user)["ref"] == FIRST_BUILTIN
        test_user.default_slide_style = "builtin:plain"
        assert deck_style(db, None, test_user)["name"] == "No builds"
        assert deck_style(db, f"style:{style.id}", test_user)["settings"] == MINE
        assert deck_style(db, "style:9999", test_user)["ref"] == "builtin:plain"
        assert find_style(db, "builtin:nope") is None and find_style(db, "style:x") is None

    def test_who_may_use_a_style(self, db, test_user, premium_user):
        theirs = SlideStyle(user_id=premium_user.id, name="Theirs", settings=PLAIN)
        db.add(theirs)
        db.commit()
        ref = f"style:{theirs.id}"
        assert usable_by(db, "builtin:wipe-and-fade", test_user, test_user.id)
        assert not usable_by(db, "builtin:nope", test_user, test_user.id)
        assert not usable_by(db, ref, test_user, test_user.id)
        assert usable_by(db, ref, test_user, premium_user.id), "the project owner's style"


class TestEndpoints:
    def test_list_create_update_default_and_delete(self, client, auth_headers, db):
        listed = client.get("/api/slide-styles", headers=auth_headers).json()
        assert [s["ref"] for s in listed["styles"]] == ["builtin:wipe-and-fade", "builtin:plain"]
        assert listed["default_ref"] == FIRST_BUILTIN
        made = client.post("/api/slide-styles", headers=auth_headers, json={"name": "  Push  it ", "settings": MINE})
        assert made.status_code == 201 and made.json()["name"] == "Push it"
        ref = made.json()["ref"]
        style_id = int(ref[6:])
        renamed = client.put(f"/api/slide-styles/{style_id}", headers=auth_headers,
                             json={"name": "Pushy", "settings": PLAIN}).json()
        assert (renamed["name"], renamed["settings"]["transition"]) == ("Pushy", None)
        assert client.put("/api/slide-styles/default", headers=auth_headers, json={"ref": ref}).json()["default_ref"] == ref

        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Demo"}).json()["id"]
        chosen = client.put(f"/api/storyboards/{sb}/slides/style", headers=auth_headers, json={"ref": ref}).json()
        assert (chosen["style_ref"], chosen["style"]["name"], chosen["exists"]) == (ref, "Pushy", True)

        assert client.delete(f"/api/slide-styles/{style_id}", headers=auth_headers).status_code == 204
        after = client.get("/api/slide-styles", headers=auth_headers).json()
        assert after["default_ref"] == FIRST_BUILTIN and len(after["styles"]) == 2
        db.expire_all()
        assert db.query(SlideDeck).one().style_ref is None

    def test_bad_settings_are_refused(self, client, auth_headers):
        bad = {"name": "x", "settings": {"transition": {"effect": "explode"}}}
        assert client.post("/api/slide-styles", headers=auth_headers, json=bad).status_code == 422
        assert client.post("/api/slide-styles", headers=auth_headers, json={"name": " ", "settings": {}}).status_code == 422
        assert client.put("/api/slide-styles/default", headers=auth_headers, json={"ref": "builtin:nope"}).status_code == 404

    def test_someone_elses_style_is_not_theirs(self, client, auth_headers, premium_auth_headers):
        ref = client.post("/api/slide-styles", headers=auth_headers, json={"name": "Mine", "settings": MINE}).json()["ref"]
        style_id = int(ref[6:])
        assert client.put(f"/api/slide-styles/{style_id}", headers=premium_auth_headers,
                          json={"name": "Taken", "settings": PLAIN}).status_code == 404
        assert client.delete(f"/api/slide-styles/{style_id}", headers=premium_auth_headers).status_code == 404
        assert client.put("/api/slide-styles/default", headers=premium_auth_headers, json={"ref": ref}).status_code == 404
        sb = client.post("/api/storyboards", headers=premium_auth_headers, json={"title": "Theirs"}).json()["id"]
        assert client.put(f"/api/storyboards/{sb}/slides/style", headers=premium_auth_headers,
                          json={"ref": ref}).status_code == 404

    def test_the_download_uses_the_chosen_style(self, client, auth_headers, tmp_path):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Demo"}).json()["id"]
        client.put(f"/api/storyboards/{sb}/slides", headers=auth_headers, json={"markdown": "# One\n\n- a"})
        first = deck_from(client.get(f"/api/storyboards/{sb}/slides/keynote", headers=auth_headers).content, tmp_path)
        assert first[0].transition.effect == "wipe"
        client.put(f"/api/storyboards/{sb}/slides/style", headers=auth_headers, json={"ref": "builtin:plain"})
        second = deck_from(client.get(f"/api/storyboards/{sb}/slides/keynote", headers=auth_headers).content, tmp_path)
        assert second[0].transition.effect is None and second[0].builds == []
        back = client.put(f"/api/storyboards/{sb}/slides/style", headers=auth_headers, json={"ref": None}).json()
        assert (back["style_ref"], back["style"]["ref"]) == (None, FIRST_BUILTIN)
