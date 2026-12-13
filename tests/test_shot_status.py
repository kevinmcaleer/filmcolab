"""
Shot status and shoot notes (issue #199): stored on the card, sent live,
counted on the project list, written to the shot list and to FCPXML to-dos.
"""
import io
import zipfile

import pytest

from app.models import CollaborationRole, StoryboardCollaborator
from app.services import websocket_manager
from app.services.fcpxml_generator import FCPXMLCard, shot_marker_attributes

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

@KEV
Hello.

! CLOSE UP
## Servo

The servo turns.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


def shots(client, headers, project_id):
    scenes = client.get(f"/api/storyboards/{project_id}/cards/hierarchy", headers=headers).json()["scenes"]
    return [shot for scene in scenes for shot in scene["shots"]]


def set_card(client, headers, project_id, card_id, **body):
    return client.put(f"/api/storyboards/{project_id}/cards/{card_id}", headers=headers, json=body)


class TestShotStatus:
    def test_new_shots_are_planned(self, client, auth_headers, project):
        assert [s["shot_status"] for s in shots(client, auth_headers, project["id"])] == ["planned", "planned"]

    def test_mark_filmed_with_a_note_then_clear_it(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        updated = set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed",
                           shoot_note="  Take 3 is the one ").json()
        assert updated["shot_status"] == "filmed" and updated["shoot_note"] == "Take 3 is the one"
        assert shots(client, auth_headers, project["id"])[0]["shoot_note"] == "Take 3 is the one"
        cleared = set_card(client, auth_headers, project["id"], intro["id"], shoot_note=None).json()
        assert cleared["shoot_note"] is None and cleared["shot_status"] == "filmed"

    def test_other_edits_keep_the_status(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="edited")
        assert set_card(client, auth_headers, project["id"], intro["id"], duration=9).json()["shot_status"] == "edited"

    def test_script_save_keeps_the_status(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed")
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers,
                   json={"markdown": SCRIPT.replace("Hello.", "Hello there.")})
        assert shots(client, auth_headers, project["id"])[0]["shot_status"] == "filmed"

    def test_unknown_status_refused(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        assert set_card(client, auth_headers, project["id"], intro["id"], shot_status="wrapped").status_code == 422

    def test_viewers_cannot_mark(self, client, db, auth_headers, premium_user, premium_auth_headers, project):
        db.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        intro = shots(client, auth_headers, project["id"])[0]
        assert set_card(client, premium_auth_headers, project["id"], intro["id"],
                        shot_status="filmed").status_code == 403

    def test_change_is_broadcast(self, client, auth_headers, project, monkeypatch):
        sent = []

        async def record(storyboard_id, card, user_id):
            sent.append(card)
        monkeypatch.setattr(websocket_manager.manager, "broadcast_card_updated", record)
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed", shoot_note="Good")
        assert sent[-1]["shot_status"] == "filmed" and sent[-1]["shoot_note"] == "Good"

    def test_project_list_counts_filmed_and_edited(self, client, auth_headers, project):
        intro, servo = shots(client, auth_headers, project["id"])
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed")
        set_card(client, auth_headers, project["id"], servo["id"], shot_status="edited")
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["shots_filmed"] == 2 and listed["shots_edited"] == 1


class TestPickupAndCut:
    """Needs pickup and cut from the edit (issue #385)."""

    def test_new_statuses_are_stored(self, client, auth_headers, project):
        intro, servo = shots(client, auth_headers, project["id"])
        assert set_card(client, auth_headers, project["id"], intro["id"], shot_status="pickup").json()["shot_status"] == "pickup"
        assert set_card(client, auth_headers, project["id"], servo["id"], shot_status="cut").json()["shot_status"] == "cut"

    def test_pickup_still_needs_filming_and_cut_does_not(self, client, auth_headers, project):
        intro, servo = shots(client, auth_headers, project["id"])
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="pickup")
        set_card(client, auth_headers, project["id"], servo["id"], shot_status="cut")
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["shots_filmed"] == 1 and listed["shots_edited"] == 0
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed")
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["shots_filmed"] == 2

    def test_shot_list_words(self, client, auth_headers, project):
        intro, servo = shots(client, auth_headers, project["id"])
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="pickup")
        set_card(client, auth_headers, project["id"], servo["id"], shot_status="cut")
        html = client.get(f"/api/lists/storyboards/{project['id']}/shots?format=html", headers=auth_headers).text
        assert ">Needs pickup<" in html and ">Cut from the edit<" in html


class TestShotListAndExport:
    def test_shot_list_has_status_and_note(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed", shoot_note="Take 3")
        listed = client.get(f"/api/lists/storyboards/{project['id']}/shots?format=json", headers=auth_headers).json()
        item = next(s for s in listed["shots"] if s["card_id"] == intro["id"])
        assert item["status"] == "filmed" and item["shoot_note"] == "Take 3"
        csv_text = client.get(f"/api/lists/storyboards/{project['id']}/shots?format=csv", headers=auth_headers).text
        assert csv_text.splitlines()[0].startswith("#,Type,Title,Status,")
        assert ",filmed," in csv_text
        html = client.get(f"/api/lists/storyboards/{project['id']}/shots?format=html", headers=auth_headers).text
        assert "<th>Status</th>" in html and ">Filmed<" in html

    @pytest.mark.parametrize("status, completed", [("planned", None), ("filmed", "0"), ("edited", "1"),
                                                   ("pickup", "0"), ("cut", "1")])
    def test_marker_follows_status(self, status, completed):
        card = FCPXMLCard(id=1, title="Intro", card_type="shot", duration=3, shot_status=status, shoot_note="Take 3")
        attributes = shot_marker_attributes(card)
        assert attributes.get("completed") == completed
        assert attributes["value"] == "Intro"
        assert ("note" in attributes) == (status != "planned")

    def test_export_writes_to_do_markers(self, client, auth_headers, project):
        intro, servo = shots(client, auth_headers, project["id"])
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed", shoot_note="Take 3")
        set_card(client, auth_headers, project["id"], servo["id"], shot_status="edited")
        response = client.get(f"/api/export/storyboards/{project['id']}/fcpxml", headers=auth_headers)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            xml = next(archive.read(name).decode() for name in archive.namelist() if name.endswith(".fcpxml"))
        assert 'value="Intro" completed="0" note="Take 3"' in xml
        assert 'value="Servo" completed="1"' in xml


def test_shoot_page(client):
    html = client.get("/storyboards/4/shoot").text
    assert 'data-storyboard-id="4"' in html and "/js/shoot.js" in html
