"""
Shot starts pinned in a real Final Cut edit (issue #390).
"""
import pytest

from app.models import CollaborationRole, StoryboardCollaborator
from app.services import websocket_manager

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello.

! CLOSE UP
## Servo

The servo turns.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


@pytest.fixture
def shots(client, auth_headers, project):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    return [shot for scene in scenes for shot in scene["shots"]]


@pytest.fixture
def broadcasts(monkeypatch):
    sent = []

    async def record(storyboard_id, message, exclude=None):
        sent.append(message)
    monkeypatch.setattr(websocket_manager.manager, "broadcast", record)
    return sent


def base(project):
    return f"/api/storyboards/{project['id']}/sequence-starts"


def test_pin_list_move_and_unpin(client, auth_headers, project, shots, broadcasts):
    intro, servo = shots
    assert client.get(base(project), headers=auth_headers, params={"sequence": "Cut 1"}).json() == {
        "sequence_name": "Cut 1", "starts": []}
    pinned = client.put(f"{base(project)}/{servo['id']}", headers=auth_headers,
                        json={"sequence_name": "  Cut 1 ", "start_seconds": 12.5})
    assert pinned.status_code == 200
    assert pinned.json()["starts"] == [{"card_id": servo["id"], "start_seconds": 12.5}]
    client.put(f"{base(project)}/{intro['id']}", headers=auth_headers, json={"sequence_name": "Cut 1", "start_seconds": 2})
    client.put(f"{base(project)}/{servo['id']}", headers=auth_headers, json={"sequence_name": "Cut 1", "start_seconds": 14})
    listed = client.get(base(project), headers=auth_headers, params={"sequence": "Cut 1"}).json()["starts"]
    assert listed == [{"card_id": intro["id"], "start_seconds": 2}, {"card_id": servo["id"], "start_seconds": 14}]
    # Another cut keeps its own times
    assert client.get(base(project), headers=auth_headers, params={"sequence": "Cut 2"}).json()["starts"] == []
    assert client.delete(f"{base(project)}/{intro['id']}", headers=auth_headers,
                         params={"sequence": "Cut 1"}).status_code == 204
    listed = client.get(base(project), headers=auth_headers, params={"sequence": "Cut 1"}).json()["starts"]
    assert [row["card_id"] for row in listed] == [servo["id"]]
    assert broadcasts[0] == {"type": "sequence_starts_changed", "sequence_name": "Cut 1", "user_id": broadcasts[0]["user_id"]}
    assert len(broadcasts) == 4


@pytest.mark.parametrize("body", [{"sequence_name": "", "start_seconds": 1}, {"sequence_name": "   ", "start_seconds": 1},
                                  {"sequence_name": "Cut", "start_seconds": -1},
                                  {"sequence_name": "x" * 256, "start_seconds": 1}])
def test_bad_pins(client, auth_headers, project, shots, body):
    assert client.put(f"{base(project)}/{shots[0]['id']}", headers=auth_headers, json=body).status_code == 422


def test_only_shots_of_this_project(client, auth_headers, pro_auth_headers, project, shots):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    body = {"sequence_name": "Cut", "start_seconds": 1}
    assert client.put(f"{base(project)}/{scenes[0]['id']}", headers=auth_headers, json=body).status_code == 404
    other = client.post("/api/storyboards", headers=pro_auth_headers, json={"title": "Other"}).json()
    client.put(f"/api/script/storyboards/{other['id']}/markdown", headers=pro_auth_headers, json={"markdown": SCRIPT})
    assert client.put(f"{base(other)}/{shots[0]['id']}", headers=pro_auth_headers, json=body).status_code == 404


def test_viewers_read_but_cannot_pin(client, db, auth_headers, project, shots, premium_user, premium_auth_headers):
    db.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=premium_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    assert client.get(base(project), headers=premium_auth_headers, params={"sequence": "Cut"}).status_code == 200
    body = {"sequence_name": "Cut", "start_seconds": 1}
    assert client.put(f"{base(project)}/{shots[0]['id']}", headers=premium_auth_headers, json=body).status_code == 403
    assert client.delete(f"{base(project)}/{shots[0]['id']}", headers=premium_auth_headers,
                         params={"sequence": "Cut"}).status_code == 403
    assert client.get(base(project), params={"sequence": "Cut"}).status_code == 401
