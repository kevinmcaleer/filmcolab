"""The slides as a Keynote file (epic #451, issue #448), made with pykeynote."""
import io
import json

import pytest
from PIL import Image
from pykeynote import Presentation

from app.models import ExportHistory, ProjectStep, Storyboard
from app.services.keynote_export import (SlidesError, build_keynote, deck_filename, gather_pictures,
                                         project_pictures, static_picture)
from app.services.workflow_steps import ensure_project_steps

DECK = """<!-- transition: wipe 0.75s -->
# Build a robot arm
## For under £50

---

# What you need

- A Raspberry Pi Pico
  - or a Pico W
- Four servos

![Logo](/static/img/icon-192.png)

???
Hold up each part.
"""


def png():
    out = io.BytesIO()
    Image.new("RGB", (64, 36), (200, 40, 40)).save(out, "PNG")
    return out.getvalue()


def no_pictures(src):
    return None, "isn't here"


def read_back(data, tmp_path):
    path = tmp_path / "back.key"
    path.write_bytes(data)
    return Presentation.open(path)


class TestBuild:
    def test_makes_a_deck_that_reads_back(self, tmp_path):
        built = build_keynote(DECK, project_pictures(1, lambda _: None, lambda _: None))
        deck = read_back(built.data, tmp_path)
        assert (built.slides, built.missing) == (2, [])
        assert [s.title for s in deck] == ["Build a robot arm", "What you need"]
        assert deck[0].subtitle == "For under £50"
        assert [p.text for p in deck[1].paragraphs] == ["A Raspberry Pi Pico", "or a Pico W", "Four servos"]
        assert deck[1].paragraphs[1].level == 1
        assert deck[1].notes == "Hold up each part."
        assert len(deck[1].images) == 1
        assert deck[0].transition.effect == "wipe"

    def test_four_by_three(self, tmp_path):
        built = build_keynote("# One", no_pictures, aspect="4:3")
        assert read_back(built.data, tmp_path).size == (1024, 768)

    def test_a_bad_aspect_or_an_empty_deck_says_what_to_do(self):
        with pytest.raises(SlidesError, match="16:9 or 4:3"):
            build_keynote("# One", no_pictures, aspect="1:1")
        with pytest.raises(SlidesError, match="no slides yet"):
            build_keynote("\n---\n", no_pictures)

    def test_a_layout_that_cannot_hold_the_text_is_an_error_not_a_crash(self):
        with pytest.raises(SlidesError, match="Couldn't make the slides"):
            build_keynote("<!-- layout: Blank -->\n# Title on a blank slide", no_pictures)


class TestPictures:
    def test_missing_pictures_are_left_out_and_named_by_slide(self, tmp_path):
        text, missing = gather_pictures("# One\n![a](x.png)\n---\n# Two\n![b](y.png)\n???\n![c](notes.png)",
                                        no_pictures, tmp_path)
        assert [(m.slide, m.src) for m in missing] == [(1, "x.png"), (2, "y.png")]
        assert "x.png" not in text and "![c](notes.png)" in text

    def test_found_pictures_are_saved_and_linked(self, tmp_path):
        text, missing = gather_pictures('# One\n![a](shot:4 "10,10 100x50")', lambda src: (png(), ".png"), tmp_path)
        assert missing == []
        assert text == '# One\n![a](picture-1.png "10,10 100x50")'
        assert (tmp_path / "picture-1.png").read_bytes() == png()

    def test_where_a_project_gets_its_pictures(self):
        keys = {5: "pictures/3/5-abc.jpg"}
        source = project_pictures(3, keys.get, lambda key: b"jpeg" if key == "pictures/3/5-abc.jpg" else None)
        assert source("shot:5") == (b"jpeg", ".jpg")
        assert source("shot:6") == (None, "that shot has no picture of its own")
        assert source("/api/pictures/pictures/3/5-abc.jpg?e=1&s=2") == (b"jpeg", ".jpg")
        assert source("/api/pictures/pictures/3/9-gone.jpg")[1] == "the picture has gone"
        assert source("/api/pictures/pictures/4/5-abc.jpg")[1] == "isn't a picture from this project"
        assert source("https://example.com/a.png")[0] is None
        assert source("/static/img/icon-192.png")[1] == ".png"
        assert source("/static/../config/settings.py")[0] is None

    def test_static_pictures_stay_in_static(self):
        assert static_picture("/static/nope.png")[0] is None

    def test_file_names(self):
        assert deck_filename("Robot arm: part 1", ".key") == "Robot arm part 1.key"
        assert deck_filename("", " slides.md") == "Slides slides.md"


def url(sb, rest):
    return f"/api/storyboards/{sb}/slides/{rest}"


class TestEndpoints:
    def project(self, client, headers, markdown=DECK):
        sb = client.post("/api/storyboards", headers=headers, json={"title": "Robot arm"}).json()["id"]
        client.put(f"/api/storyboards/{sb}/slides", headers=headers, json={"markdown": markdown})
        return sb

    def test_download_keynote(self, client, auth_headers, db, tmp_path):
        sb = self.project(client, auth_headers, DECK + "\n---\n# Three\n![x](https://example.com/x.png)\n")
        response = client.get(url(sb, "keynote"), headers=auth_headers)
        assert response.status_code == 200
        assert response.headers["content-disposition"] == 'attachment; filename="Robot arm.key"'
        assert json.loads(response.headers["x-slides-missing"]) == [{
            "slide": 3, "src": "https://example.com/x.png",
            "reason": "isn't a picture from this project, so it can't be put in"}]
        assert len(read_back(response.content, tmp_path)) == 3
        assert db.query(ExportHistory).filter_by(storyboard_id=sb, export_type="keynote").count() == 1

    def test_the_download_ticks_the_slides_step(self, client, auth_headers, db):
        sb = self.project(client, auth_headers)
        ensure_project_steps(db.get(Storyboard, sb), db)
        db.commit()
        client.get(url(sb, "keynote"), headers=auth_headers)
        db.expire_all()
        step = db.query(ProjectStep).filter_by(storyboard_id=sb, key="make_slides").one()
        assert (step.status, step.done_by) == ("done", "FilmColab")

    def test_a_shot_picture_goes_in(self, client, auth_headers, cut_storage, tmp_path):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()["id"]
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                   json={"markdown": "### Hook\n\n! TALKING HEAD\nHello.\n"})
        shot = client.get(f"/api/storyboards/{sb}/cards/hierarchy", headers=auth_headers).json()["scenes"][0]["shots"][0]
        client.put(f"/api/storyboards/{sb}/cards/{shot['id']}/picture", headers=auth_headers,
                   files={"file": ("s.png", png(), "image/png")})
        written = client.put(f"/api/storyboards/{sb}/slides", headers=auth_headers,
                             json={"markdown": f"# Hello\n![The shot](shot:{shot['id']})"}).json()
        assert written["pictures"][f"shot:{shot['id']}"].startswith("/api/pictures/pictures/")
        response = client.get(url(sb, "keynote"), headers=auth_headers)
        assert json.loads(response.headers["x-slides-missing"]) == []
        assert len(read_back(response.content, tmp_path)[0].images) == 1

    def test_four_by_three_and_errors(self, client, auth_headers):
        sb = self.project(client, auth_headers)
        assert client.get(url(sb, "keynote?aspect=4:3"), headers=auth_headers).status_code == 200
        assert client.get(url(sb, "keynote?aspect=2:1"), headers=auth_headers).status_code == 422
        client.put(f"/api/storyboards/{sb}/slides", headers=auth_headers, json={"markdown": ""})
        response = client.get(url(sb, "keynote"), headers=auth_headers)
        assert response.status_code == 422 and "no slides yet" in response.json()["detail"]

    def test_download_markdown(self, client, auth_headers):
        sb = self.project(client, auth_headers)
        response = client.get(url(sb, "markdown"), headers=auth_headers)
        assert response.text == DECK
        assert response.headers["content-disposition"] == 'attachment; filename="Robot arm slides.md"'

    def test_needs_access(self, client, auth_headers, premium_auth_headers):
        sb = self.project(client, auth_headers)
        assert client.get(url(sb, "keynote")).status_code == 401
        assert client.get(url(sb, "keynote"), headers=premium_auth_headers).status_code == 403
        assert client.get(url(sb, "markdown"), headers=premium_auth_headers).status_code == 403
