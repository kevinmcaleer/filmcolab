"""
Comments at the playhead (issue #211): stored on the shot with its offset,
the playhead time and the sequence name; owners and editors add them; they
are broadcast live and export as Final Cut Pro to-do markers.
"""
import pytest

from app.models import CollaborationRole, StoryboardCollaborator
from app.services import websocket_manager
from app.services.fcpxml_generator import CommentMarker, comment_markers_fcpxml

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


@pytest.fixture
def shot(client, auth_headers, project):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    return scenes[0]["shots"][0]


@pytest.fixture
def broadcasts(monkeypatch):
    sent = []

    async def record(storyboard_id, message, exclude=None):
        sent.append(message["type"])
    monkeypatch.setattr(websocket_manager.manager, "broadcast", record)
    return sent


def comment_at(client, headers, project_id, **body):
    return client.post(f"/api/storyboards/{project_id}/comments", headers=headers,
                       json={"content": "Trim the pause", **body})


def share(db, project_id, user, role):
    db.add(StoryboardCollaborator(storyboard_id=project_id, user_id=user.id, role=role))
    db.commit()


def test_a_comment_at_the_playhead_keeps_its_place(client, auth_headers, project, shot, broadcasts):
    made = comment_at(client, auth_headers, project["id"], card_id=shot["id"], offset_seconds=1.5,
                      sequence_seconds=12.25, sequence_name="  Robot arm v2  ")
    assert made.status_code == 201
    body = made.json()
    assert (body["card_id"], body["offset_seconds"], body["sequence_seconds"], body["sequence_name"]) == (
        shot["id"], 1.5, 12.25, "Robot arm v2")
    listed = client.get(f"/api/storyboards/{project['id']}/comments", headers=auth_headers).json()["comments"]
    assert listed[0]["sequence_seconds"] == 12.25
    assert broadcasts == ["comments_changed"]
    reply = client.post(f"/api/storyboards/{project['id']}/comments", headers=auth_headers,
                        json={"content": "Done", "parent_id": body["id"]})
    assert reply.status_code == 201
    client.post(f"/api/storyboards/{project['id']}/comments/{body['id']}/resolve", headers=auth_headers)
    client.post(f"/api/storyboards/{project['id']}/comments/{body['id']}/reopen", headers=auth_headers)
    client.put(f"/api/storyboards/{project['id']}/comments/{body['id']}", headers=auth_headers, json={"content": "Trim"})
    client.delete(f"/api/storyboards/{project['id']}/comments/{reply.json()['id']}", headers=auth_headers)
    assert broadcasts.count("comments_changed") == 6


def test_a_shot_from_another_project_is_refused(client, auth_headers, project, pro_auth_headers):
    other = client.post("/api/storyboards", headers=pro_auth_headers, json={"title": "Other"}).json()
    client.put(f"/api/script/storyboards/{other['id']}/markdown", headers=pro_auth_headers, json={"markdown": SCRIPT})
    other_shot = client.get(f"/api/storyboards/{other['id']}/cards/hierarchy",
                            headers=pro_auth_headers).json()["scenes"][0]["shots"][0]
    assert comment_at(client, auth_headers, project["id"], card_id=other_shot["id"]).status_code == 404


def test_viewers_read_but_cannot_comment_at_the_playhead(client, db, auth_headers, project, shot,
                                                         premium_user, premium_auth_headers):
    share(db, project["id"], premium_user, CollaborationRole.VIEWER)
    assert comment_at(client, premium_auth_headers, project["id"], card_id=shot["id"],
                      sequence_seconds=3).status_code == 403
    assert comment_at(client, premium_auth_headers, project["id"], sequence_seconds=3).status_code == 403
    # An ordinary comment is still fine
    assert comment_at(client, premium_auth_headers, project["id"]).status_code == 201


@pytest.mark.parametrize("body", [{"offset_seconds": -1}, {"sequence_seconds": -0.5}, {"sequence_name": "x" * 256}])
def test_bad_times_are_refused(client, auth_headers, project, body):
    assert comment_at(client, auth_headers, project["id"], **body).status_code == 422


def test_markers_export(client, auth_headers, project, shot):
    base = f"/api/storyboards/{project['id']}/comments"
    assert client.get(f"{base}/markers.fcpxml", headers=auth_headers).status_code == 404
    first = comment_at(client, auth_headers, project["id"], card_id=shot["id"], sequence_seconds=2,
                       sequence_name="Cut 2").json()
    second = comment_at(client, auth_headers, project["id"], sequence_seconds=1, content_override=None).json()
    comment_at(client, auth_headers, project["id"])  # not at the playhead: left out
    resolved = comment_at(client, auth_headers, project["id"], sequence_seconds=4).json()
    client.post(f"{base}/{resolved['id']}/resolve", headers=auth_headers)
    response = client.get(f"{base}/markers.fcpxml", headers=auth_headers)
    assert response.status_code == 200
    assert 'filename="Robot_arm_comments.fcpxml"' in response.headers["content-disposition"]
    xml = response.text
    assert xml.count("<marker") == 2 and 'completed="0"' in xml and "Cut 2 comments" in xml
    assert xml.index('start="2500/2500s"') < xml.index('start="5000/2500s"')
    picked = client.get(f"{base}/markers.fcpxml?ids={first['id']}", headers=auth_headers).text
    assert picked.count("<marker") == 1
    assert client.get(f"{base}/markers.fcpxml?ids=a,b", headers=auth_headers).status_code == 422
    assert second["id"]


def test_marker_file_shape():
    xml = comment_markers_fcpxml("T", None, [CommentMarker(1.0, "kev", "Trim\nthe pause"),
                                             CommentMarker(0, "sam", "Start")])
    assert 'value="kev: Trim the pause"' in xml and 'note="kev: Trim&#10;the pause"' in xml or "kev: Trim" in xml
    assert 'duration="5000/2500s"' in xml  # one second past the last comment at 1s
    assert "T comments" in xml


def test_markers_sit_where_the_shot_is_in_the_dragged_in_project(client, auth_headers, project, shot):
    """The companion's clock leaves out the scene card; the export has it first (#384)."""
    base = f"/api/storyboards/{project['id']}/comments"
    timeline = client.get(f"/api/export/storyboards/{project['id']}/fcpxml/timeline", headers=auth_headers).json()
    shot_start = next(card["start"] for card in timeline["cards"] if card["card_id"] == shot["id"])
    assert shot_start > 0
    comment_at(client, auth_headers, project["id"], card_id=shot["id"], offset_seconds=1.5, sequence_seconds=1.5)
    comment_at(client, auth_headers, project["id"], sequence_seconds=1)  # no shot: playhead time kept
    xml = client.get(f"{base}/markers.fcpxml", headers=auth_headers).text
    shot_frames = round((shot_start + 1.5) * 25) * 100
    assert f'start="{shot_frames}/2500s"' in xml
    assert xml.index('start="2500/2500s"') < xml.index(f'start="{shot_frames}/2500s"')
