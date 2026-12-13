"""
Pins and last-opened times are each person's own (issue #478).
"""
import pytest

from app.models import ProjectUserState, StoryboardCollaborator, CollaborationRole


def listed(client, headers):
    return client.get("/api/storyboards", headers=headers).json()["storyboards"]


def make(client, headers, title):
    return client.post("/api/storyboards", json={"title": title}, headers=headers).json()


@pytest.fixture
def shared(client, premium_auth_headers, auth_headers, db):
    """A project owned by the premium user that the free user can edit."""
    project = make(client, premium_auth_headers, "Shared")
    me = client.get("/api/auth/me", headers=auth_headers).json()
    db.add(StoryboardCollaborator(storyboard_id=project["id"], user_id=me["id"], role=CollaborationRole.EDITOR))
    db.commit()
    return project


def test_a_project_is_not_pinned_until_you_pin_it(client, premium_auth_headers):
    project = make(client, premium_auth_headers, "One")
    assert listed(client, premium_auth_headers)[0]["pinned"] is False
    pinned = client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": True}, headers=premium_auth_headers)
    assert pinned.status_code == 200
    assert pinned.json()["pinned"] is True
    assert listed(client, premium_auth_headers)[0]["pinned"] is True


def test_unpinning(client, premium_auth_headers):
    project = make(client, premium_auth_headers, "One")
    client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": True}, headers=premium_auth_headers)
    unpinned = client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": False}, headers=premium_auth_headers)
    assert unpinned.json()["pinned"] is False
    assert listed(client, premium_auth_headers)[0]["pinned"] is False


def test_pinning_twice_keeps_one_row(client, premium_auth_headers, db):
    project = make(client, premium_auth_headers, "One")
    for _ in range(2):
        client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": True}, headers=premium_auth_headers)
    assert db.query(ProjectUserState).filter(ProjectUserState.storyboard_id == project["id"]).count() == 1


def test_a_collaborators_pin_is_their_own(client, premium_auth_headers, auth_headers, shared):
    pinned = client.put(f"/api/storyboards/{shared['id']}/pin", json={"pinned": True}, headers=auth_headers)
    assert pinned.status_code == 200
    assert listed(client, auth_headers)[0]["pinned"] is True
    assert listed(client, premium_auth_headers)[0]["pinned"] is False


def test_you_cannot_pin_a_project_you_cannot_open(client, premium_auth_headers, auth_headers):
    project = make(client, premium_auth_headers, "Private")
    refused = client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": True}, headers=auth_headers)
    assert refused.status_code in (403, 404)


def test_the_list_is_in_the_order_you_last_opened(client, premium_auth_headers):
    first = make(client, premium_auth_headers, "First")
    second = make(client, premium_auth_headers, "Second")
    client.get(f"/api/storyboards/{first['id']}", headers=premium_auth_headers)
    titles = [p["title"] for p in listed(client, premium_auth_headers)]
    assert titles == ["First", "Second"]
    assert listed(client, premium_auth_headers)[0]["opened_at"] is not None
    client.get(f"/api/storyboards/{second['id']}", headers=premium_auth_headers)
    assert [p["title"] for p in listed(client, premium_auth_headers)] == ["Second", "First"]


def test_a_collaborator_opening_a_project_does_not_reorder_the_owners_list(
        client, premium_auth_headers, auth_headers, shared):
    other = make(client, premium_auth_headers, "Mine")
    client.get(f"/api/storyboards/{other['id']}", headers=premium_auth_headers)
    client.get(f"/api/storyboards/{shared['id']}", headers=auth_headers)
    assert [p["title"] for p in listed(client, premium_auth_headers)][0] == "Mine"


def test_peeking_is_not_opening(client, premium_auth_headers, db):
    project = make(client, premium_auth_headers, "Peeked")
    client.get(f"/api/storyboards/{project['id']}?peek=true", headers=premium_auth_headers)
    assert db.query(ProjectUserState).filter(ProjectUserState.storyboard_id == project["id"]).count() == 0


def test_deleting_a_project_removes_its_pins(client, premium_auth_headers, db):
    project = make(client, premium_auth_headers, "Gone")
    client.put(f"/api/storyboards/{project['id']}/pin", json={"pinned": True}, headers=premium_auth_headers)
    assert client.delete(f"/api/storyboards/{project['id']}", headers=premium_auth_headers).status_code == 204
    assert db.query(ProjectUserState).count() == 0
