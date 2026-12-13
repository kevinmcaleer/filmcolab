"""
Tests for the Python port of the editor's markdown <-> cards conversion (Issue #80).
"""
from fastapi import status

from app.models import Character
from app.services.script_parser import (
    calculate_duration, cards_to_markdown, insert_missing_shot_markers, parse_editor_cards,
    parse_editor_scenes,
)


class TestEditorParser:
    def test_scenes_shots_titles_and_durations(self):
        scenes = parse_editor_scenes(
            "// Title: X\n\n### INT. A - DAY\n\n! WIDE SHOT\n## Opening\n\nHello there friend.\n"
            "// Duration: 12s\n\n! CU\n\nSecond.\n---\n### EXT. B - NIGHT\n"
        )
        assert [s.title for s in scenes] == ["INT. A - DAY", "EXT. B - NIGHT"]
        first, second = scenes[0].shots
        assert (first.title, first.camera_direction, first.content, first.duration) == \
            ("Opening", "WIDE SHOT", "Hello there friend.", 12)
        assert (second.title, second.duration) == ("CU", calculate_duration("Second."))

    def test_text_needs_a_shot_marker_as_in_the_editor(self):
        markdown = "### INT. A - DAY\nKev walks in.\nHe sits.\n"
        assert [(c.type, c.title) for c in parse_editor_cards(markdown)] == [("scene", "INT. A - DAY")]
        fixed, added = insert_missing_shot_markers(markdown)
        assert (fixed, added) == ("### INT. A - DAY\n\n! SHOT\n\nKev walks in.\nHe sits.\n", 1)
        shot = parse_editor_cards(fixed)[1]
        assert (shot.title, shot.content) == ("SHOT", "Kev walks in.\nHe sits.")

    def test_marker_insertion_matches_the_editor(self):
        # Same inputs and outputs as insertMissingShotMarkers in storyboard_detail.js
        cases = {
            "### A\n\nText": "### A\n\n! SHOT\n\nText",
            "### A\n// c\nText\n### B\n! W\n": "### A\n\n! SHOT\n\n// c\nText\n### B\n! W\n",
            "### A\n## Title\n": "### A\n## Title\n",
            "### A\n---\n": "### A\n---\n",
            "### A\n": "### A\n",
            "// Title: T\nIntro.\n### B\n! W\n": "// Title: T\n! SHOT\n\nIntro.\n### B\n! W\n",
            "### A\n! W\nHi\n---\nLoose": "### A\n! W\nHi\n---\n! SHOT\n\nLoose",
            "### A\n## Opening\nWords": "### A\n## Opening\n! SHOT\n\nWords",
            "// Title: T\n## Only a title": "// Title: T\n## Only a title",
        }
        for markdown, expected in cases.items():
            assert insert_missing_shot_markers(markdown)[0] == expected

    def test_shots_before_any_scene_get_an_untitled_scene(self):
        scenes = parse_editor_scenes("! WIDE\n\nThen a shot.")
        assert [s.title for s in scenes] == ["Untitled Scene"]
        assert [s.title for s in scenes[0].shots] == ["WIDE"]

    def test_empty(self):
        assert parse_editor_scenes("") == []
        assert parse_editor_scenes(None) == []

    def test_duration_bounds(self):
        assert calculate_duration("") == 3
        assert calculate_duration("word " * 5) == 4
        assert calculate_duration("word " * 5000) == 300


class TestCardsToMarkdown:
    def test_round_trip(self):
        scenes = [
            {"card_type": "scene", "title": "int. a - day", "markdown_content": None, "duration": None, "shots": [
                {"card_type": "shot", "title": "Opening", "camera_direction": "wide shot",
                 "markdown_content": "Hello.", "duration": 7},
                {"card_type": "shot", "title": "CU", "camera_direction": "CU", "markdown_content": "", "duration": None},
            ]},
            {"card_type": "scene", "title": "EXT. B - NIGHT", "shots": []},
        ]
        markdown = cards_to_markdown("Film", "About it", scenes,
                                     [{"name": "kev", "description": "Host", "character_notes": "Energetic"},
                                      {"name": "KEV"}, {"name": "Ana", "description": None, "character_notes": None}])
        assert markdown.startswith("// Title: Film\n// Description: About it\n// Resources:\n"
                                   '// @KEV, Host, "Energetic"\n// @ANA\n\n### INT. A - DAY\n')
        assert "! WIDE SHOT\n\n## Opening\n\nHello.\n\n// Duration: 7s\n" in markdown
        parsed = parse_editor_scenes(markdown)
        assert [s.title for s in parsed] == ["INT. A - DAY", "EXT. B - NIGHT"]
        assert [(s.title, s.duration) for s in parsed[0].shots] == [("Opening", 7), ("CU", 3)]

    def test_untitled(self):
        assert cards_to_markdown("", None, []) == "// Title: Untitled project\n\n"


class TestMarkdownEndpoints:
    def test_get_includes_storyboard_characters(self, client, auth_headers, db, test_user):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pilot"}).json()
        db.add(Character(user_id=test_user.id, storyboard_id=sb["id"], name="Kev", description="Host"))
        db.commit()
        response = client.get(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["markdown"] == "// Title: Pilot\n// Resources:\n// @KEV, Host\n\n"

    def test_put_parses_and_reports(self, client, auth_headers):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pilot"}).json()
        long_title = "X" * 300
        response = client.put(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers,
                              json={"markdown": f"### {long_title}\nNo marker here.\n"})
        assert response.status_code == status.HTTP_200_OK
        body = response.json()
        assert (body["scenes"], body["shots"], body["created"]) == (1, 1, 2)
        assert body["warnings"] == ["Added 1 ! SHOT line so all of the text is in a shot"]
        hierarchy = client.get(f"/api/storyboards/{sb['id']}/cards/hierarchy", headers=auth_headers).json()
        assert len(hierarchy["scenes"][0]["title"]) == 255

    def test_plain_text_with_no_scene_heading_gives_a_scene_and_shot(self, client, auth_headers):
        # Issue #323: a script written as plain headings and paragraphs
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
        markdown = ("# Hook\nEver wanted a robot arm on your desk?\n\n"
                    "# Intro\nHi robot makers, Kev here.\n\n- show the finished arm\n")
        body = client.put(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers,
                          json={"markdown": markdown}).json()
        assert (body["scenes"], body["shots"]) == (1, 1)
        scene = client.get(f"/api/storyboards/{sb['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"][0]
        assert scene["title"] == "Untitled Scene"
        assert "Hi robot makers, Kev here." in scene["shots"][0]["markdown_content"]
        stored = client.get(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers).json()["markdown"]
        assert stored == "! SHOT\n\n" + markdown

    def test_card_limit_applies(self, client, auth_headers):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pilot"}).json()
        markdown = "".join(f"### INT. S{i} - DAY\n\n! WIDE\n\nText.\n\n" for i in range(100))
        response = client.put(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers,
                              json={"markdown": markdown})
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestShotTitleAboveItsMarker:
    """Issue #324: `## Title` before `! MARKER` names the shot that follows."""

    TITLE_FIRST = ("### INT. WORKSHOP - DAY\n## Hook\n! CLOSE ON\nHello.\n\n"
                   "## Intro\n! MEDIUM SHOT\nHi robot makers.\n")
    TITLE_AFTER = ("### INT. WORKSHOP - DAY\n! CLOSE ON\n## Hook\nHello.\n\n"
                   "! MEDIUM SHOT\n## Intro\nHi robot makers.\n")

    def shots(self, markdown):
        return [(c.title, c.camera_direction, c.content) for c in parse_editor_cards(markdown) if c.type == "shot"]

    def test_both_orders_give_the_same_cards(self):
        expected = [("Hook", "CLOSE ON", "Hello."), ("Intro", "MEDIUM SHOT", "Hi robot makers.")]
        assert self.shots(self.TITLE_FIRST) == expected
        assert self.shots(self.TITLE_AFTER) == expected

    def test_title_first_on_the_first_shot_of_a_scene_with_blank_lines(self):
        markdown = "### A\n\n## Hook\n\n! CLOSE ON\n\nHello.\n\n### B\n\n## Outro\n\n! WIDE\n\nBye."
        assert [s[0] for s in self.shots(markdown)] == ["Hook", "Outro"]

    def test_a_title_straight_after_a_marker_stays_with_it(self):
        # As cards_to_markdown writes a titled shot with no text
        markdown = "### A\n\n! CLOSE\n\n## Hook\n\n! WIDE\n\n## Next\n\nText."
        assert [s[0] for s in self.shots(markdown)] == ["Hook", "Next"]

    def test_the_stored_script_splits_title_first_shots_into_their_own_blocks(self):
        from app.services.script_store import split_script
        _, blocks = split_script(self.TITLE_FIRST)
        assert [b.text.split("\n")[0] for b in blocks] == ["### INT. WORKSHOP - DAY", "## Hook", "## Intro"]
        assert [b.card.title for b in blocks] == ["INT. WORKSHOP - DAY", "Hook", "Intro"]

    def test_a_changed_title_first_shot_keeps_its_title_above(self):
        from app.services.script_store import merge_cards_into_script
        scenes = [{"card_type": "scene", "title": "INT. WORKSHOP - DAY", "markdown_content": "", "shots": [
            {"card_type": "shot", "title": "Cold open", "camera_direction": "CLOSE ON", "markdown_content": "Hello.",
             "duration": calculate_duration("Hello.")},
            {"card_type": "shot", "title": "Intro", "camera_direction": "MEDIUM SHOT", "markdown_content": "Hi robot makers.",
             "duration": calculate_duration("Hi robot makers.")},
        ]}]
        merged = merge_cards_into_script(self.TITLE_FIRST, scenes)
        assert merged.startswith("### INT. WORKSHOP - DAY\n\n## Cold open\n! CLOSE ON\n\nHello.\n")
        assert merged.endswith("## Intro\n! MEDIUM SHOT\nHi robot makers.\n")


class TestReadingSpeed:
    """Issue #326: timings use the project owner's words a minute."""

    def test_duration_follows_the_reading_speed(self):
        words = " ".join(["word"] * 30)
        assert calculate_duration(words) == 12 + 2
        assert calculate_duration(words, 180) == 10 + 2
        assert calculate_duration(words, 120) == 15 + 2

    def test_profile_sets_it_and_projects_report_the_owners(self, client, auth_headers):
        assert client.put("/api/auth/me", headers=auth_headers, json={"words_per_minute": 30}).status_code == 422
        me = client.put("/api/auth/me", headers=auth_headers, json={"words_per_minute": 180}).json()
        assert me["words_per_minute"] == 180
        assert client.get("/api/auth/me", headers=auth_headers).json()["words_per_minute"] == 180
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
        assert client.get(f"/api/storyboards/{sb['id']}", headers=auth_headers).json()["words_per_minute"] == 180

    def test_projects_default_to_150(self, client, auth_headers):
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
        assert sb["words_per_minute"] == 150

    def test_the_script_is_timed_at_the_owners_speed(self, client, auth_headers):
        client.put("/api/auth/me", headers=auth_headers, json={"words_per_minute": 180})
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
        words = " ".join(["word"] * 30)
        client.put(f"/api/script/storyboards/{sb['id']}/markdown", headers=auth_headers,
                   json={"markdown": f"### A\n\n! WIDE\n\n{words}\n"})
        shot = client.get(f"/api/storyboards/{sb['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"][0]["shots"][0]
        assert shot["duration"] == 12
