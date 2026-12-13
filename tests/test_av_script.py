"""
Tests for the two-column (AV) view of a script (issue #367).
"""
from pathlib import Path

from fastapi import status

from app.api import script as script_api
from app.models import Storyboard
from app.services.av_script import ASIDE, CUE, HEADING, NAME, TEXT, av_script, clock, render_av_pdf, split_shot
from tests.test_script_renderer import no_network, page_count, pdf_text  # noqa: F401 (no_network is a fixture)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "breakdown"
MAKER = (FIXTURES / "maker.md").read_text()
FILM = (FIXTURES / "film.md").read_text()


class TestRows:
    def test_the_tutorial_has_each_shot_beside_its_spoken_lines(self):
        script = av_script(MAKER, words_per_minute=150)
        assert script.title == "Build a Robot Arm with a Raspberry Pi Pico"
        assert [s.title for s in script.sections] == ["Intro", "What you need", "Printing the parts", "Wiring", "The code", "Outro"]
        hook, broll = script.sections[0].rows
        assert hook.picture == [(HEADING, "Talking head: Hook")]
        assert hook.sound[0] == (NAME, "KEV")
        assert hook.sound[1][1].startswith("Today we're building a robot arm")
        assert broll.picture == [(HEADING, "B-roll"), (TEXT, "The finished robot arm picks up a jelly bean and drops it into a cup.")]
        assert broll.sound == []

    def test_rows_are_numbered_and_timed_at_the_reading_speed(self):
        script = av_script(MAKER, words_per_minute=150)
        rows = [row for section in script.sections for row in section.rows]
        assert [row.number for row in rows] == list(range(1, 9))
        assert rows[0].start == 0
        for before, after in zip(rows, rows[1:]):
            assert after.start == before.start + before.seconds
        assert script.seconds == rows[-1].start + rows[-1].seconds
        assert av_script(MAKER, words_per_minute=100).seconds > script.seconds

    def test_a_screenplay_puts_action_on_the_left_and_speech_on_the_right(self):
        row = av_script(FILM).sections[0].rows[0]
        assert row.picture[0] == (HEADING, "Close-up: Kettle boils")
        assert row.picture[1][1].startswith("A kettle whistles on the stove.")
        assert row.sound[:3] == [(NAME, "MARA"), (ASIDE, "(quietly)"), (TEXT, "One more job. Then I'm done.")]
        assert (ASIDE, "CUT TO:") in av_script(FILM).sections[0].rows[-1].picture

    def test_with_no_cues_anywhere_the_plain_text_is_what_is_said(self):
        script = av_script("### Hook\n\n! TALKING HEAD\n\nHi, Kev here.\nToday, a robot arm.\n\n// B-roll: the arm waving\n// Note: smile\n")
        row = script.sections[0].rows[0]
        assert row.picture == [(HEADING, "Talking head"), (CUE, "B-roll: the arm waving")]
        assert row.sound == [(TEXT, "Hi, Kev here. Today, a robot arm.")]

    def test_split_shot_ends_a_speech_at_a_blank_line(self):
        picture, sound = split_shot("@KEV\nHello.\n\nHe waves.\n// On screen: Subscribe", plain_is_spoken=False)
        assert sound == [(NAME, "KEV"), (TEXT, "Hello.")]
        assert picture == [(TEXT, "He waves."), (CUE, "On screen: Subscribe")]

    def test_text_in_no_shot_and_an_empty_script(self):
        # Loose text gets a shot of its own, as it does when the script is saved
        loose = av_script("Just words.")
        assert [row.sound for row in loose.sections[0].rows] == [[(TEXT, "Just words.")]]
        assert av_script("").sections == []
        assert av_script(None).seconds == 0

    def test_clock(self):
        assert (clock(0), clock(75), clock(600)) == ("0:00", "1:15", "10:00")


class TestPdf:
    def test_the_pdf_has_both_columns_and_the_times(self):
        pdf = render_av_pdf(MAKER)
        assert pdf.startswith(b"%PDF")
        assert page_count(pdf) == 2
        text = pdf_text(pdf)
        for expected in ["Build a Robot Arm with a Raspberry Pi Pico", "Picture", "Sound", "INTRO", "Talking head: Hook",
                         "KEV", "0:15", "8 shots, about 2:10 at 150 words a minute"]:
            assert expected in text

    def test_a_section_heading_is_not_left_at_the_foot_of_a_page(self):
        text = pdf_text(render_av_pdf(MAKER)).split("\n")
        # Each page starts again with the column names; OUTRO comes after the second set
        second_page = len(text) - 1 - text[::-1].index("Picture")
        assert text.index("OUTRO") > second_page

    def test_a_long_script_runs_over_pages_and_an_empty_one_still_renders(self):
        long_script = "### Part\n\n" + "".join(f"! WIDE\n\n@KEV\n{'Words ' * 120}\n\n" for _ in range(20))
        assert page_count(render_av_pdf(long_script)) >= 4
        assert page_count(render_av_pdf("")) == 1


class TestApi:
    def test_render_takes_the_two_column_layout(self, client, auth_headers, no_network):
        response = client.post("/api/script/render", headers=auth_headers, json={
            "markdown": MAKER, "title": "Arm", "layout": "av", "words_per_minute": 120,
        })
        assert response.status_code == status.HTTP_200_OK
        assert response.headers["content-type"] == "application/pdf"
        assert "at 120 words a minute" in pdf_text(response.content)

    def test_screenplay_is_still_the_default(self, client, auth_headers, no_network):
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": MAKER})
        assert "Picture" not in pdf_text(response.content).split("\n")

    def test_bad_layout_or_speed_is_refused(self, client, auth_headers, no_network):
        for extra in ({"layout": "three"}, {"layout": "av", "words_per_minute": 5}):
            response = client.post("/api/script/render", headers=auth_headers, json={"markdown": "x", **extra})
            assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_two_column_is_drawn_here_even_with_a_hosted_converter(self, client, auth_headers, monkeypatch):
        monkeypatch.setattr(script_api.settings, "MD2SCRIPT_URL", "http://md2script.invalid/render")
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": MAKER, "layout": "av"})
        assert response.status_code == status.HTTP_200_OK
        assert "Talking head: Hook" in pdf_text(response.content)

    def test_a_project_renders_two_column_at_its_owners_speed(self, client, auth_headers, db, test_user, no_network):
        test_user.words_per_minute = 180
        sb = Storyboard(user_id=test_user.id, title="Robot build", script_markdown=MAKER)
        db.add(sb)
        db.commit()
        response = client.post(f"/api/script/storyboards/{sb.id}/render?layout=av", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert "at 180 words a minute" in pdf_text(response.content)
