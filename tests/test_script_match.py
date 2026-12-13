"""
The script against what was said in a cut (issue #441): text matching with a
script and a transcript that differ in known ways, the suggested chapters,
and updating the script as one new version.
"""
import pytest

from app.models import CollaborationRole, CutTranscript, ScriptVersion, Storyboard, StoryboardCollaborator
from app.services.script_match import (
    apply_changes, match_report, match_words, moved_scenes, normalise, script_hash, spoken_lines, updated_script,
)
from tests.conftest import make_ready_cut

SCRIPT = """# Robot arm

### Intro

! SHOT
Hello and welcome to the channel.
Today we build a robot arm from scratch.

### Parts

! SHOT
## Close up
! SHOT
- You need four servos and a Pico.
Also grab some screws and a hot glue gun.
// note: hold the Pico up
This line never got said at all in the end.

### Wrap up

! SHOT
@KEV
(smiling)
Thanks for watching, see you next time.
"""

# Said on the day: "back" slipped in, the robot arm line moved after the
# parts, the glue gun was cut, a battery line was added and one line dropped
SAID = ("Hello and welcome back to the channel. You need four servos and a Pico. Also grab some screws. "
        "Oh and by the way I forgot to mention the battery pack. Today we build a robot arm from scratch. "
        "Thanks for watching, see you next time.")


def words(text=SAID, step=0.4):
    return [{"word": word, "start": round(i * step, 2), "end": round(i * step + 0.3, 2)}
            for i, word in enumerate(text.split())]


class Scene:
    def __init__(self, id, title):
        self.id, self.title = id, title


SCENES = [Scene(11, "Intro"), Scene(12, "Parts"), Scene(13, "Wrap up")]


def statuses(report):
    return [(row["text"][:20], row["status"]) for row in report["lines"]]


def test_spoken_lines_leave_out_headings_markers_comments_and_cues():
    lines = spoken_lines(SCRIPT)
    assert [(line.scene, line.text[:12]) for line in lines] == [
        (0, "Hello and we"), (0, "Today we bui"), (1, "You need fou"), (1, "Also grab so"), (1, "This line ne"),
        (2, "Thanks for w"),
    ]
    assert lines[2].prefix == "- "
    assert spoken_lines("! SHOT\nCUT TO:\nKEV\nSay it.\n")[0].text == "Say it."
    assert normalise("Pico.") == "pico" and normalise("don't") == "dont"


def test_shots_before_any_scene_are_scene_one():
    assert [line.scene for line in spoken_lines("! SHOT\nHi there you.\n### Two\n! SHOT\nBye now.\n")] == [0, 1]


def test_lines_said_changed_dropped_moved_and_added():
    report = match_report(SCRIPT, words(), SCENES)
    assert statuses(report) == [
        ("Hello and welcome to", "said"), ("Today we build a rob", "moved"), ("You need four servos", "said"),
        ("Also grab some screw", "changed"), ("This line never got ", "dropped"), ("Thanks for watching,", "said"),
    ]
    assert report["counts"] == {"said": 3, "changed": 1, "dropped": 1, "moved": 1, "added": 1}
    changed = report["lines"][3]
    assert changed["said"] == "Also grab some screws." and changed["seconds"] == 5.6
    assert report["added"] == [{"after_line": 14, "text": "Oh and by the way I forgot to mention the battery pack.",
                                "seconds": 7.2}]


def test_suggested_chapters_and_moved_scenes():
    report = match_report(SCRIPT, words(), SCENES)
    assert [(c["title"], c["seconds"]) for c in report["chapters"]] == [("Intro", 0.0), ("Parts", 2.8),
                                                                         ("Wrap up", 15.2)]
    assert moved_scenes({0: 10.0, 1: 2.0, 2: 12.0}) == [1]
    # The whole Parts scene said first moves it
    said = "You need four servos and a Pico. Also grab some screws and a hot glue gun. Hello and welcome to the channel."
    assert match_report(SCRIPT, words(said), SCENES)["moved_scenes"] in ([11], [12])


def test_changes_make_the_script_say_what_was_said():
    report = match_report(SCRIPT, words(), SCENES)
    assert [(c["kind"], c["line"]) for c in report["changes"]] == [("change", 14), ("drop", 16), ("add", 14)]
    everything = updated_script(SCRIPT, words(), [c["id"] for c in report["changes"]])
    assert "Also grab some screws.\n\nOh and by the way I forgot to mention the battery pack.\n" in everything
    assert "never got said" not in everything and "// note: hold the Pico up" in everything
    # The moved line stays where it was written
    assert "Hello and welcome to the channel.\nToday we build" in everything
    # Only what was chosen
    one = updated_script(SCRIPT, words(), ["drop-16"])
    assert "never got said" not in one and "hot glue gun" in one
    assert updated_script(SCRIPT, words(), []) == SCRIPT


def test_rewritten_list_lines_keep_their_mark():
    script = "### A\n! SHOT\n- Plug the servo into pin five.\n"
    report = match_report(script, words("Plug the servo into pin six now."), [Scene(1, "A")])
    change = report["changes"][0]
    assert change["kind"] == "change"
    assert apply_changes(script, spoken_lines(script), [change]) == "### A\n! SHOT\n- Plug the servo into pin six now.\n"


def test_nothing_said_and_no_script():
    report = match_report(SCRIPT, [], SCENES)
    assert report["counts"]["dropped"] == 6 and report["chapters"] == [] and report["added"] == []
    assert match_report("", words(), [])["added"][0]["after_line"] == -1
    assert match_words([], []).lines == []
    assert script_hash(None) == script_hash("")


@pytest.fixture
def project(client, auth_headers, db, pro_user):
    made = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{made['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    db.add(StoryboardCollaborator(storyboard_id=made["id"], user_id=pro_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    return db.get(Storyboard, made["id"])


@pytest.fixture
def cut(db, project):
    made = make_ready_cut(db, project.id, frames=500)
    db.add(CutTranscript(cut_id=made.id, status="ready", progress=100, engine="custom", words=words()))
    db.commit()
    return made


def test_compare_through_the_api(client, auth_headers, pro_auth_headers, cut, db):
    body = client.get(f"/api/cuts/{cut.id}/script-match", headers=auth_headers).json()
    assert body["can_edit"] is True and body["counts"]["moved"] == 1
    parts = next(c for c in body["chapters"] if c["title"] == "Parts")
    assert (parts["start_frame"], parts["placed"]) == (70, False)
    viewer = client.get(f"/api/cuts/{cut.id}/script-match", headers=pro_auth_headers).json()
    assert viewer["can_edit"] is False


def test_no_transcript_yet(client, auth_headers, project, db):
    bare = make_ready_cut(db, project.id)
    assert client.get(f"/api/cuts/{bare.id}/script-match", headers=auth_headers).status_code == 404


def test_place_the_chapters_found(client, auth_headers, pro_auth_headers, cut):
    body = client.get(f"/api/cuts/{cut.id}/script-match", headers=auth_headers).json()
    parts = next(c for c in body["chapters"] if c["title"] == "Parts")
    choice = {"script_hash": body["script_hash"], "scene_ids": [parts["scene_id"]]}
    assert client.post(f"/api/cuts/{cut.id}/script-match/chapters", headers=pro_auth_headers,
                       json=choice).status_code == 403
    placed = client.post(f"/api/cuts/{cut.id}/script-match/chapters", headers=auth_headers, json=choice).json()
    row = next(c for c in placed if c["card_id"] == parts["scene_id"])
    assert (row["start_frame"], row["placed"]) == (70, True)
    missing = client.post(f"/api/cuts/{cut.id}/script-match/chapters", headers=auth_headers,
                          json={"script_hash": body["script_hash"], "scene_ids": [999999]})
    assert missing.status_code == 404


def test_update_the_script_as_one_version(client, auth_headers, cut, project, db):
    body = client.get(f"/api/cuts/{cut.id}/script-match", headers=auth_headers).json()
    url = f"/api/cuts/{cut.id}/script-match/script"
    assert client.post(url, headers=auth_headers, json={"script_hash": body["script_hash"], "change_ids": []}).status_code == 400
    done = client.post(url, headers=auth_headers,
                       json={"script_hash": body["script_hash"], "change_ids": [c["id"] for c in body["changes"]]})
    assert done.status_code == 200 and done.json()["changed"] == 3
    db.refresh(project)
    assert "battery pack" in project.script_markdown and "never got said" not in project.script_markdown
    versions = db.query(ScriptVersion).filter(ScriptVersion.storyboard_id == project.id).all()
    assert any("never got said" in version.markdown for version in versions)
    # The comparison was made against the old script, so it is refused now
    again = client.post(url, headers=auth_headers, json={"script_hash": body["script_hash"], "change_ids": ["drop-16"]})
    assert again.status_code == 409
    fresh = client.get(f"/api/cuts/{cut.id}/script-match", headers=auth_headers).json()
    assert fresh["counts"]["dropped"] == 0 and fresh["counts"]["changed"] == 0


def test_already_in_the_script(client, auth_headers, cut):
    body = client.get(f"/api/cuts/{cut.id}/script-match", headers=auth_headers).json()
    refused = client.post(f"/api/cuts/{cut.id}/script-match/script", headers=auth_headers,
                          json={"script_hash": body["script_hash"], "change_ids": ["change-999"]})
    assert refused.status_code == 400


def test_a_reworded_line_takes_the_rest_of_its_sentence():
    script = ("### Hook\n! SHOT\nEver wanted a robot arm on your desk? Today we build one.\n"
              "### Parts\n! SHOT\nHere's everything you need: four servos and a Pico.\n")
    said = ("Hi, I'm Kev, and today we're building a robot arm from scratch. First we'll look at the parts "
            "you need: four servos and a Raspberry Pi Pico. Then we wire it all up.")
    report = match_report(script, words(said), [Scene(1, "Hook"), Scene(2, "Parts")])
    assert [row["said"] for row in report["lines"]] == [
        "Hi, I'm Kev, and today we're building a robot arm from scratch.",
        "First we'll look at the parts you need: four servos and a Raspberry Pi Pico.",
    ]
    assert [run["text"] for run in report["added"]] == ["Then we wire it all up."]
