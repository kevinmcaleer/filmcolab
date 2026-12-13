"""What was decided about the script breakdown is kept on the project (issue #359)."""
import pytest

from app.models import Storyboard, StoryboardCollaborator, CollaborationRole


@pytest.fixture
def boards(db, test_user, premium_user):
    owned = Storyboard(user_id=test_user.id, title="Mine")
    edited = Storyboard(user_id=premium_user.id, title="Edited")
    viewed = Storyboard(user_id=premium_user.id, title="Viewed")
    db.add_all([owned, edited, viewed])
    db.commit()
    for sb, role in [(edited, CollaborationRole.EDITOR), (viewed, CollaborationRole.VIEWER)]:
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=test_user.id, role=role, invited_by=premium_user.id))
    db.commit()
    return owned, edited, viewed


def test_a_new_project_has_no_choices(client, auth_headers, boards):
    owned, _, _ = boards
    assert client.get(f"/api/storyboards/{owned.id}", headers=auth_headers).json()["breakdown_choices"] is None


def test_choices_are_saved_and_tidied(client, auth_headers, boards):
    owned, _, _ = boards
    response = client.put(f"/api/storyboards/{owned.id}", headers=auth_headers, json={"breakdown_choices": {
        "dismissed": ["Cup", "  mat ", "cup", ""],
        "names": {"SG90  Servos": " SG90 servo ", "": "nothing"},
        "groups": {"craft knife": "tools"},
    }})
    assert response.status_code == 200
    expected = {"dismissed": ["cup", "mat"], "names": {"sg90 servos": "SG90 servo"}, "groups": {"craft knife": "tools"}}
    assert response.json()["breakdown_choices"] == expected
    assert client.get(f"/api/storyboards/{owned.id}", headers=auth_headers).json()["breakdown_choices"] == expected


def test_saving_something_else_keeps_the_choices(client, auth_headers, boards):
    owned, _, _ = boards
    client.put(f"/api/storyboards/{owned.id}", headers=auth_headers, json={"breakdown_choices": {"dismissed": ["cup"]}})
    response = client.put(f"/api/storyboards/{owned.id}", headers=auth_headers, json={"notes": "Buy tape"})
    assert response.json()["breakdown_choices"]["dismissed"] == ["cup"]


def test_an_unknown_group_is_refused(client, auth_headers, boards):
    owned, _, _ = boards
    response = client.put(f"/api/storyboards/{owned.id}", headers=auth_headers,
                          json={"breakdown_choices": {"groups": {"cup": "crockery"}}})
    assert response.status_code == 422


def test_an_editor_may_save_choices_and_a_viewer_may_not(client, auth_headers, boards):
    _, edited, viewed = boards
    choices = {"breakdown_choices": {"dismissed": ["cup"]}}
    assert client.put(f"/api/storyboards/{edited.id}", headers=auth_headers, json=choices).status_code == 200
    assert client.put(f"/api/storyboards/{viewed.id}", headers=auth_headers, json=choices).status_code == 403


def test_an_editor_still_cannot_rename_the_project_with_it(client, auth_headers, boards):
    _, edited, _ = boards
    response = client.put(f"/api/storyboards/{edited.id}", headers=auth_headers,
                          json={"title": "Theirs now", "breakdown_choices": {"dismissed": ["cup"]}})
    assert response.status_code == 403
