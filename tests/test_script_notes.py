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


# --- Notes at the end of the script (Dec 2026) ------------------------------

AT_END = SCRIPT + "\n" + NOTES.rstrip("\n") + "\n"


def test_notes_at_the_end_are_not_the_last_shots():
    # Not its content, its time, or a `// Duration:` for it
    assert cards_of(AT_END) == cards_of(SCRIPT)
    script = parse_script(AT_END)
    assert not any("servo" in element.text.lower() for element in script.elements)


def test_notes_written_at_the_top_move_to_the_end_once():
    from app.services.script_notes import notes_at_end, script_notes
    moved = notes_at_end(WITH_NOTES)
    assert moved == AT_END
    assert notes_at_end(moved) == moved
    assert notes_at_end(SCRIPT) == SCRIPT
    assert notes_at_end(None) == ""
    assert script_notes(moved) == script_notes(WITH_NOTES)


def test_the_migration_moves_stored_notes_and_leaves_the_rest(db):
    db_session = db
    import importlib.util
    from pathlib import Path

    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from app.models.storyboard import Storyboard
    from app.models.user import User

    path = Path(__file__).parent.parent / "alembic/versions/20261216_1300_e7b3d9f1a2c4_move_script_notes_to_end.py"
    spec = importlib.util.spec_from_file_location("move_script_notes_to_end", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.notes_at_end(WITH_NOTES) == AT_END

    user = User(email="n@example.com", username="notes", hashed_password="x")
    db_session.add(user)
    db_session.flush()
    top = Storyboard(title="Top", user_id=user.id, script_markdown=WITH_NOTES.replace("// Notes", "// NOTES"))
    plain = Storyboard(title="Plain", user_id=user.id, script_markdown=SCRIPT)
    empty = Storyboard(title="Empty", user_id=user.id, script_markdown=None)
    db_session.add_all([top, plain, empty])
    db_session.commit()

    connection = db_session.connection()
    with Operations.context(MigrationContext.configure(connection)):
        module.upgrade()
    db_session.commit()
    rows = dict(db_session.execute(sa.text("SELECT title, script_markdown FROM storyboards")).fetchall())
    assert rows["Top"] == AT_END.replace("// Notes", "// NOTES")
    assert rows["Plain"] == SCRIPT
    assert rows["Empty"] is None
