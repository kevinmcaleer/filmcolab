"""
Tests for the local script parser and PDF renderer (Issue #81).
"""
import base64
import re
import zlib
from pathlib import Path

import httpx
import pytest
from fastapi import status

from app.api import script as script_api
from app.models import Card, CardType, Storyboard
from app.services.script_parser import (
    ACTION, CHARACTER, DIALOGUE, PARENTHETICAL, SCENE_HEADING, SHOT, SHOT_TITLE,
    TRANSITION, character_name, parse_script,
)
from app.services.script_renderer import render_script_pdf

EPIC = Path(__file__).resolve().parent.parent / "design" / "epic.md"


def sample_script() -> str:
    """The example script in design/epic.md."""
    return re.search(r"```markdown\n(// Title: UGREEN.*?)```", EPIC.read_text(), re.S).group(1)


def pdf_text(pdf: bytes) -> str:
    """The text drawn on every page, from the (compressed) content streams."""
    shown = []
    for stream in re.findall(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        # reportlab writes content streams as ASCII85 over Flate
        data = zlib.decompress(base64.a85decode(stream.strip().removesuffix(b"~>")))
        shown += re.findall(rb"\((.*?)\) Tj", data)
    return "\n".join(s.decode("latin-1").replace("\\(", "(").replace("\\)", ")") for s in shown)


def page_count(pdf: bytes) -> int:
    return len(re.findall(rb"/Type /Page\b", pdf))


class TestParser:
    def test_sample_script_structure(self):
        script = parse_script(sample_script())

        assert script.title == "UGREEN DH2300 NAS Review - Black Friday Special"
        assert script.metadata["host"] == "Kevin (KevsRobots)"
        assert script.metadata["hashtags"] == "#UGREENNAS #UGREEN"
        # Golden structure: kinds in order, with the opening of each element
        assert [(e.kind, e.text[:24]) for e in script.elements] == [
            (SCENE_HEADING, "INT. STUDIO - DAY"),
            (SHOT, "CLOSE ON"),
            (ACTION, "The UGREEN DH2300 NAS si"),
            (CHARACTER, "KEVIN"),
            (PARENTHETICAL, "(enthusiastically)"),
            (DIALOGUE, "Here's a question: where"),
            (ACTION, "Kevin picks up the NAS d"),
            (CHARACTER, "KEVIN"),
            (DIALOGUE, "This is the UGREEN DH230"),
            (SHOT, "WIDE SHOT"),
            (ACTION, "Kevin sets the device do"),
            (CHARACTER, "KEVIN"),
            (DIALOGUE, "Ahoy there Makers, my na"),
            (TRANSITION, "CUT TO:"),
            (SCENE_HEADING, "INT. STUDIO - CONTINUOUS"),
        ]
        assert script.scenes() == ["INT. STUDIO - DAY", "INT. STUDIO - CONTINUOUS"]
        assert script.characters() == ["KEVIN"]

    def test_comments_shot_titles_and_multiline_blocks(self):
        script = parse_script(
            "// Title: Test\n// Resources:\n// @KEV, Lead, \"Host\"\n\n"
            "### int. lab - night\n## Opening\n!\n// a note\n"
            "Line one\nline two\n\n"
            "@KEV (V.O.)\nFirst line\nsecond line\n(beat)\nAfter the beat\n"
            ">> fade out.\n"
        )
        assert script.resources == ['@KEV, Lead, "Host"']
        assert [(e.kind, e.text) for e in script.elements] == [
            (SCENE_HEADING, "INT. LAB - NIGHT"),
            (SHOT_TITLE, "Opening"),
            (SHOT, "SHOT"),
            (ACTION, "Line one line two"),
            (CHARACTER, "KEV (V.O.)"),
            (DIALOGUE, "First line second line"),
            (PARENTHETICAL, "(beat)"),
            (DIALOGUE, "After the beat"),
            (TRANSITION, "FADE OUT."),
        ]
        assert script.characters() == ["KEV"]
        assert character_name("ANNA (CONT'D)") == "ANNA"

    def test_front_matter_stops_at_first_other_comment(self):
        script = parse_script("// Title: A\n// B-roll: not metadata\n\n### INT. X - DAY\n")
        assert script.metadata == {"title": "A"}
        assert script.scenes() == ["INT. X - DAY"]

    def test_empty_and_untitled(self):
        assert parse_script("").elements == []
        assert parse_script(None).title == ""
        script = parse_script("Just some action.\r\n")
        assert [(e.kind, e.text) for e in script.elements] == [(ACTION, "Just some action.")]


class TestRenderer:
    def test_sample_renders_title_page_and_script(self):
        pdf = render_script_pdf(sample_script())
        assert pdf.startswith(b"%PDF")
        assert page_count(pdf) == 2  # title page + one page of script
        text = pdf_text(pdf)
        assert "UGREEN DH2300 NAS REVIEW - BLACK FRIDAY SPECIAL" in text
        assert "Host: Kevin (KevsRobots)" in text
        for expected in ["INT. STUDIO - DAY", "CLOSE ON", "KEVIN", "(enthusiastically)", "CUT TO:", "INT. STUDIO - CONTINUOUS"]:
            assert expected in text
        # Shot titles are storyboard-only
        assert "## " not in text

    def test_long_speech_breaks_with_more_and_contd(self):
        markdown = "### INT. A - DAY\n\n@KEV\n" + "Words " * 1500 + "\n"
        pdf = render_script_pdf(markdown)
        text = pdf_text(pdf)
        pages = page_count(pdf)
        assert pages >= 3
        assert text.count("(MORE)") == pages - 1
        assert text.count("KEV (CONT'D)") == pages - 1
        assert "2." in text.split("\n")  # page numbers from the second page

    def test_long_action_breaks_across_pages(self):
        pdf = render_script_pdf("### INT. A - DAY\n\n" + "goes on " * 3000)
        assert page_count(pdf) >= 3

    def test_font_size_is_clamped(self):
        small = render_script_pdf("### INT. A - DAY\n\n" + "Action. " * 400, font_size=2)
        big = render_script_pdf("### INT. A - DAY\n\n" + "Action. " * 400, font_size=99)
        assert page_count(small) < page_count(big)

    def test_untitled_script_has_no_title_page(self):
        pdf = render_script_pdf("### INT. A - DAY\n\nHello.")
        assert page_count(pdf) == 1


@pytest.fixture
def no_network(monkeypatch):
    """Fail the test if anything tries to reach the hosted converter."""
    class Offline:
        def __init__(self, *args, **kwargs):
            raise AssertionError("network used")
    monkeypatch.setattr(httpx, "AsyncClient", Offline)
    monkeypatch.setattr(script_api.settings, "MD2SCRIPT_URL", "")


class TestScriptAPI:
    def test_render_offline(self, client, auth_headers, no_network):
        response = client.post("/api/script/render", headers=auth_headers, json={
            "markdown": sample_script(), "title": "NAS / Review", "font_size": 12, "use_vector": True,
        })
        assert response.status_code == status.HTTP_200_OK
        assert response.headers["content-type"] == "application/pdf"
        assert response.headers["content-disposition"] == 'inline; filename="NAS  Review.pdf"'
        assert "INT. STUDIO - DAY" in pdf_text(response.content)

    def test_render_requires_login(self, client, no_network):
        assert client.post("/api/script/render", json={"markdown": "x"}).status_code == status.HTTP_401_UNAUTHORIZED

    def test_render_rejects_bad_font_size(self, client, auth_headers, no_network):
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": "x", "font_size": 400})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_render_failure_is_500(self, client, auth_headers, no_network, monkeypatch):
        def boom(*args):
            raise RuntimeError("bad font")
        monkeypatch.setattr(script_api, "render_script_pdf", boom)
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": "x"})
        assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
        assert response.json()["detail"] == "Failed to render script"

    def test_storyboard_render_uses_scene_order(self, client, auth_headers, db, test_user, no_network):
        sb = Storyboard(user_id=test_user.id, title="Robot build", description="Episode 1")
        db.add(sb)
        db.commit()
        second = Card(storyboard_id=sb.id, title="ext. yard - day", position=2, card_type=CardType.SCENE)
        first = Card(storyboard_id=sb.id, title="int. lab - day", position=1, card_type=CardType.SCENE)
        db.add_all([second, first])
        db.commit()
        db.add_all([
            Card(storyboard_id=sb.id, title="Bench", position=1, card_type=CardType.SHOT, parent_card_id=first.id,
                 camera_direction="WIDE SHOT", markdown_content="@KEV\nHello there."),
            Card(storyboard_id=sb.id, title="Yard", position=1, card_type=CardType.SHOT, parent_card_id=second.id,
                 markdown_content="Rain falls."),
        ])
        db.commit()

        response = client.post(f"/api/script/storyboards/{sb.id}/render", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        lines = pdf_text(response.content).split("\n")
        assert lines.index("INT. LAB - DAY") < lines.index("WIDE SHOT") < lines.index("KEV") \
            < lines.index("EXT. YARD - DAY") < lines.index("SHOT") < lines.index("Rain falls.")
        assert "Description: Episode 1" in lines

    def test_storyboard_render_needs_access(self, client, premium_auth_headers, db, test_user, no_network):
        sb = Storyboard(user_id=test_user.id, title="Private")
        db.add(sb)
        db.commit()
        response = client.post(f"/api/script/storyboards/{sb.id}/render", headers=premium_auth_headers)
        assert response.status_code in (status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND)


class FakeResponse:
    def __init__(self, status_code, content=b"", text=""):
        self.status_code, self.content, self.text = status_code, content, text


def fake_client(result):
    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json):
            Client.calls.append((url, json))
            if isinstance(result, Exception):
                raise result
            return result
    Client.calls = []
    return Client


class TestHostedConverter:
    """MD2SCRIPT_URL switches back to the hosted md2script service."""

    URL = "https://md2script.example/convert-text"

    def test_uses_hosted_converter_when_configured(self, client, auth_headers, monkeypatch):
        Client = fake_client(FakeResponse(200, b"%PDF-hosted"))
        monkeypatch.setattr(script_api.settings, "MD2SCRIPT_URL", self.URL)
        monkeypatch.setattr(script_api.httpx, "AsyncClient", Client)
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": "x", "title": "T"})
        assert response.content == b"%PDF-hosted"
        assert Client.calls[0][0] == self.URL

    @pytest.mark.parametrize("result,expected", [
        (FakeResponse(500, text="down"), status.HTTP_502_BAD_GATEWAY),
        (httpx.ReadTimeout("slow"), status.HTTP_504_GATEWAY_TIMEOUT),
        (httpx.ConnectError("refused"), status.HTTP_502_BAD_GATEWAY),
    ])
    def test_hosted_errors(self, client, auth_headers, monkeypatch, result, expected):
        monkeypatch.setattr(script_api.settings, "MD2SCRIPT_URL", self.URL)
        monkeypatch.setattr(script_api.httpx, "AsyncClient", fake_client(result))
        response = client.post("/api/script/render", headers=auth_headers, json={"markdown": "x"})
        assert response.status_code == expected
