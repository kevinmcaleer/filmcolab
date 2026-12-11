"""
The script is stored as typed and card changes are merged into it (epic #303,
issues #294–#296).
"""
from fastapi import status

from app.services.script_parser import parse_editor_scenes
from app.services.script_store import merge_cards_into_script, split_script

SCRIPT = (
    "// Title: Demo\n"
    "// Author: Kev\n"
    "// my comment at the top\n"
    "\n"
    "### INT. LAB - DAY\n"
    "\n"
    "! WIDE SHOT\n"
    "\n"
    "// a plain comment in a shot\n"
    "// Note: bring the robot\n"
    "Hello there.\n"
    "[[ boneyard note ]]\n"
    "/* block comment */\n"
    "\n"
    "! CLOSE UP\n"
    "\n"
    "Text.\n"
    "\n"
    "\n"
    "\n"
    "### EXT. YARD - NIGHT\n"
    "// comment under the heading\n"
    "\n"
    "! DRONE\n"
    "\n"
    "Up high.\n"
)


def hierarchy_from(markdown):
    """Card records as the editor's sync would store them."""
    scenes = []
    for scene in parse_editor_scenes(markdown):
        scenes.append({
            "card_type": "scene", "title": scene.title, "markdown_content": scene.content,
            "shots": [{"card_type": "shot", "title": s.title, "markdown_content": s.content,
                       "camera_direction": s.camera_direction, "duration": s.duration}
                      for s in scene.shots],
        })
    return scenes


class TestSplit:
    def test_preamble_and_a_block_per_card(self):
        preamble, blocks = split_script(SCRIPT)
        assert preamble.startswith("// Title: Demo\n// Author: Kev\n")
        assert [b.card.title for b in blocks] == ["INT. LAB - DAY", "WIDE SHOT", "CLOSE UP",
                                                  "EXT. YARD - NIGHT", "DRONE"]
        assert preamble + "".join(b.text for b in blocks) == SCRIPT

    def test_heading_without_a_card_stays_with_the_text_before(self):
        preamble, blocks = split_script("### \n! WIDE\n\nHi\n! \n")
        assert preamble == "### \n"
        assert len(blocks) == 1 and blocks[0].text == "! WIDE\n\nHi\n! \n"


class TestMerge:
    def test_unchanged_cards_keep_the_script_byte_for_byte(self):
        assert merge_cards_into_script(SCRIPT, hierarchy_from(SCRIPT)) == SCRIPT

    def test_changed_card_is_rewritten_with_its_comments(self):
        scenes = hierarchy_from(SCRIPT)
        scenes[0]["shots"][0]["markdown_content"] = "// Note: bring the robot\nHello again."
        merged = merge_cards_into_script(SCRIPT, scenes)
        assert "// a plain comment in a shot\n" in merged
        assert "Hello again." in merged and "Hello there." not in merged
        assert "// my comment at the top\n" in merged
        # The other cards are untouched
        assert "! CLOSE UP\n\nText.\n" in merged
        assert "### EXT. YARD - NIGHT\n// comment under the heading\n" in merged
        assert [s.content for s in parse_editor_scenes(merged)[0].shots][0] == \
            "// Note: bring the robot\nHello again."

    def test_new_card_is_added_in_place(self):
        scenes = hierarchy_from(SCRIPT)
        scenes[0]["shots"].insert(1, {"card_type": "shot", "title": "Insert", "camera_direction": "MEDIUM",
                                      "markdown_content": "Middle.", "duration": None})
        merged = merge_cards_into_script(SCRIPT, scenes)
        assert merged.index("/* block comment */") < merged.index("! MEDIUM\n\n## Insert\n\nMiddle.\n") \
            < merged.index("! CLOSE UP")
        assert "// a plain comment in a shot\n" in merged

    def test_deleted_card_is_taken_out(self):
        scenes = hierarchy_from(SCRIPT)
        del scenes[0]["shots"][1]
        merged = merge_cards_into_script(SCRIPT, scenes)
        assert "CLOSE UP" not in merged and "Text." not in merged
        assert "// a plain comment in a shot\n" in merged and "! DRONE" in merged

    def test_reordered_scenes_move_their_text(self):
        scenes = list(reversed(hierarchy_from(SCRIPT)))
        merged = merge_cards_into_script(SCRIPT, scenes)
        assert merged.index("### EXT. YARD") < merged.index("### INT. LAB")
        assert "// a plain comment in a shot\n" in merged
        assert "// comment under the heading\n" in merged

    def test_card_added_after_a_script_without_a_final_newline(self):
        script = "### A\n\n! WIDE\n\nHi"
        scenes = hierarchy_from(script)
        scenes.append({"card_type": "scene", "title": "B", "markdown_content": "", "shots": []})
        assert merge_cards_into_script(script, scenes) == "### A\n\n! WIDE\n\nHi\n\n### B\n\n"


def make_project(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Demo"}).json()["id"]


def script_url(storyboard_id):
    return f"/api/script/storyboards/{storyboard_id}/markdown"


class TestStoredScript:
    def test_put_then_get_returns_the_text_as_typed(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        assert client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT}).status_code == 200
        assert client.get(script_url(sb), headers=auth_headers).json()["markdown"] == SCRIPT

    def test_text_is_kept_when_the_card_sync_fails(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        markdown = "// keep me\n" + "".join(f"### INT. S{i} - DAY\n\n! WIDE\n\nText.\n\n" for i in range(100))
        response = client.put(script_url(sb), headers=auth_headers, json={"markdown": markdown})
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert client.get(script_url(sb), headers=auth_headers).json()["markdown"] == markdown

    def test_card_edit_outside_the_editor_keeps_comments(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        hierarchy = client.get(f"/api/storyboards/{sb}/cards/hierarchy", headers=auth_headers).json()
        close_up = hierarchy["scenes"][0]["shots"][1]
        response = client.put(f"/api/storyboards/{sb}/cards/{close_up['id']}", headers=auth_headers,
                              json={"markdown_content": "New words."})
        assert response.status_code == 200
        script = client.get(script_url(sb), headers=auth_headers).json()["markdown"]
        assert "New words." in script and "\nText.\n" not in script
        for kept in ("// Author: Kev", "// my comment at the top", "// a plain comment in a shot",
                     "[[ boneyard note ]]", "// comment under the heading"):
            assert kept in script

    def test_card_delete_outside_the_editor(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        hierarchy = client.get(f"/api/storyboards/{sb}/cards/hierarchy", headers=auth_headers).json()
        yard = hierarchy["scenes"][1]
        client.delete(f"/api/storyboards/{sb}/cards/{yard['id']}", headers=auth_headers)
        script = client.get(script_url(sb), headers=auth_headers).json()["markdown"]
        assert "EXT. YARD" not in script and "// a plain comment in a shot" in script

    def test_project_not_saved_since_is_built_from_cards(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.post(f"/api/storyboards/{sb}/cards", headers=auth_headers,
                    json={"title": "Intro", "card_type": "scene"})
        assert client.get(script_url(sb), headers=auth_headers).json()["markdown"] == \
            "// Title: Demo\n\n### INTRO\n\n"


THREE = (
    "### ONE\n\n! WIDE\n\nFirst.\n\n"
    "### TWO\n\n! CLOSE\n\nSecond.\n\n! MEDIUM\n\nSecond b.\n\n"
    "### THREE\n\n! DRONE\n\nThird.\n"
)


def ids_by_text(client, auth_headers, sb):
    """{scene title or shot text: (id, scene title)} for the project's cards."""
    scenes = client.get(f"/api/storyboards/{sb}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    found = {}
    for scene in scenes:
        found[scene["title"]] = (scene["id"], None)
        for shot in scene["shots"]:
            found[shot["markdown_content"]] = (shot["id"], scene["title"])
    return found, [s["title"] for s in scenes], [[sh["markdown_content"] for sh in s["shots"]] for s in scenes]


class TestCardsKeepTheirIds:
    """Cards are matched by content, so pictures and statuses stay on the right shot (#301)."""

    def save(self, client, auth_headers, sb, markdown):
        response = client.put(script_url(sb), headers=auth_headers, json={"markdown": markdown})
        assert response.status_code == 200
        return response.json()

    def test_a_scene_typed_in_the_middle_leaves_the_others_alone(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        self.save(client, auth_headers, sb, THREE)
        before, _, _ = ids_by_text(client, auth_headers, sb)
        result = self.save(client, auth_headers, sb, THREE.replace("### TWO", "### NEW\n\n! WIDE\n\nNew.\n\n### TWO"))
        after, titles, _ = ids_by_text(client, auth_headers, sb)
        assert titles == ["ONE", "NEW", "TWO", "THREE"]
        assert (result["created"], result["updated"], result["deleted"]) == (2, 0, 0)
        for key in ("ONE", "TWO", "THREE", "First.", "Second.", "Second b.", "Third."):
            assert after[key][0] == before[key][0]

    def test_deleting_the_first_scene_keeps_the_later_ids(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        self.save(client, auth_headers, sb, THREE)
        before, _, _ = ids_by_text(client, auth_headers, sb)
        result = self.save(client, auth_headers, sb, THREE[THREE.index("### TWO"):])
        after, titles, _ = ids_by_text(client, auth_headers, sb)
        assert titles == ["TWO", "THREE"]
        assert result["deleted"] == 1  # the scene; its shot goes with it
        assert after["Second."][0] == before["Second."][0] and after["Third."][0] == before["Third."][0]

    def test_a_shot_moved_to_another_scene_keeps_its_id(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        self.save(client, auth_headers, sb, THREE)
        before, _, _ = ids_by_text(client, auth_headers, sb)
        moved = THREE.replace("! MEDIUM\n\nSecond b.\n\n", "").replace("Third.\n", "Third.\n\n! MEDIUM\n\nSecond b.\n")
        result = self.save(client, auth_headers, sb, moved)
        after, _, shots = ids_by_text(client, auth_headers, sb)
        assert shots == [["First."], ["Second."], ["Third.", "Second b."]]
        assert after["Second b."] == (before["Second b."][0], "THREE")
        assert result["created"] == 0 and result["deleted"] == 0

    def test_reordered_scenes_keep_their_ids_and_shots(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        self.save(client, auth_headers, sb, THREE)
        before, _, _ = ids_by_text(client, auth_headers, sb)
        one = THREE[:THREE.index("### TWO")]
        rest = THREE[THREE.index("### TWO"):]
        result = self.save(client, auth_headers, sb, rest + "\n" + one)
        after, titles, shots = ids_by_text(client, auth_headers, sb)
        assert titles == ["TWO", "THREE", "ONE"]
        assert shots == [["Second.", "Second b."], ["Third."], ["First."]]
        assert all(after[k][0] == before[k][0] for k in before)
        assert result["created"] == 0 and result["deleted"] == 0

    def test_an_edited_shot_keeps_its_id(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        self.save(client, auth_headers, sb, THREE)
        before, _, _ = ids_by_text(client, auth_headers, sb)
        self.save(client, auth_headers, sb, THREE.replace("Second.", "Second, rewritten."))
        after, _, _ = ids_by_text(client, auth_headers, sb)
        assert after["Second, rewritten."][0] == before["Second."][0]


class TestReadersUseTheStoredScript:
    """Exports and the PDF read the script as written (#302)."""

    def test_json_export_carries_the_script(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        exported = client.get(f"/api/export/storyboards/{sb}/json", headers=auth_headers).json()
        assert exported["script"] == SCRIPT
        assert len(exported["cards"]) == 5

    def test_markdown_export_is_the_script_as_written(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        response = client.get(f"/api/export/storyboards/{sb}/markdown", headers=auth_headers)
        assert response.status_code == 200
        assert response.text == SCRIPT
        assert response.headers["content-type"].startswith("text/markdown")
        assert response.headers["content-disposition"] == 'attachment; filename="Demo.md"'

    def test_markdown_export_needs_access(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        assert client.get(f"/api/export/storyboards/{sb}/markdown").status_code == status.HTTP_401_UNAUTHORIZED

    def test_project_pdf_renders_the_stored_script(self, client, auth_headers, monkeypatch):
        from app.api import script as script_api
        rendered = {}

        def fake_render(markdown, title, font_size):
            rendered["markdown"] = markdown
            return b"%PDF-1.4"
        monkeypatch.setattr(script_api, "render_script_pdf", fake_render)
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        response = client.post(f"/api/script/storyboards/{sb}/render", headers=auth_headers)
        assert response.status_code == 200
        assert rendered["markdown"] == SCRIPT

    def test_renaming_the_project_updates_the_title_line(self, client, auth_headers):
        sb = make_project(client, auth_headers)
        client.put(script_url(sb), headers=auth_headers, json={"markdown": SCRIPT})
        client.put(f"/api/storyboards/{sb}", headers=auth_headers, json={"title": "Robot film"})
        script = client.get(script_url(sb), headers=auth_headers).json()["markdown"]
        assert script == SCRIPT.replace("// Title: Demo", "// Title: Robot film")


class TestTitleLine:
    def test_only_a_title_on_the_first_line_changes(self):
        from app.services.script_store import with_script_title
        assert with_script_title("// Title: A\nx\n", "B") == "// Title: B\nx\n"
        assert with_script_title("x\n// Title: A\n", "B") == "x\n// Title: A\n"
        assert with_script_title(None, "B") is None
