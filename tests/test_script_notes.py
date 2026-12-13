"""
Notes in the script (issue #27): a `// Notes` block of `//` lines. They make
no card, take no time, and stay out of the script PDF's text and title page.
"""
from app.services.script_parser import calculate_duration, parse_editor_cards, parse_script

NOTES = "// Notes\n// - Mention the servo kit\n//\n// Sponsor: read it before the build\n// Duration: 99\n\n"
SCRIPT = "// Title: Robot arm\n\n### Hook\n\n! WIDE\n\nThis arm cost under 30 pounds.\n"
WITH_NOTES = SCRIPT.replace("### Hook", NOTES + "### Hook")


def cards_of(markdown):
    return [(c.type, c.title, c.content, c.duration) for c in parse_editor_cards(markdown)]


def test_notes_make_no_cards_and_take_no_time():
    assert cards_of(WITH_NOTES) == cards_of(SCRIPT)
    assert cards_of(WITH_NOTES)[-1][3] == calculate_duration("This arm cost under 30 pounds.")


def test_notes_stay_out_of_the_script_pdf():
    script = parse_script(WITH_NOTES)
    assert script.metadata == {"title": "Robot arm"}
    assert not any("servo" in element.text.lower() for element in script.elements)


def test_saving_a_script_with_notes_keeps_them_and_makes_no_shots(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
    url = f"/api/script/storyboards/{project['id']}/markdown"
    assert client.put(url, headers=auth_headers, json={"markdown": WITH_NOTES}).status_code == 200
    assert client.get(url, headers=auth_headers).json()["markdown"] == WITH_NOTES
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    assert [scene["title"] for scene in scenes] == ["Hook"]
    assert [shot["markdown_content"] for shot in scenes[0]["shots"]] == ["This arm cost under 30 pounds."]


def test_the_project_carries_the_script_notes_for_the_companion(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
    read = client.get(f"/api/storyboards/{project['id']}?peek=true", headers=auth_headers).json()
    assert read["script_notes"] == ""
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": WITH_NOTES})
    read = client.get(f"/api/storyboards/{project['id']}?peek=true", headers=auth_headers).json()
    assert read["script_notes"] == "- Mention the servo kit\n\nSponsor: read it before the build\nDuration: 99"


def test_script_notes_reads_the_block_as_the_panel_does():
    from app.services.script_notes import script_notes
    assert script_notes(None) == ""
    assert script_notes("### Hook\n") == ""
    assert script_notes("//  NOTES\n//One\n//   indented\n\n// not a note\n") == "One\n  indented"
