"""
Tests for collaborator role enforcement (VIEWER is read-only, EDITOR can write).
"""
import pytest
from fastapi import status

from app.models import (
    Storyboard, Card, CardType, StoryboardCollaborator, CollaborationRole
)
from app.models.character import Character
from app.models.production import Location, Prop


def _shared_storyboard(db, owner, collaborator, role):
    """Create a storyboard owned by `owner` with one scene and one shot, shared with `collaborator`."""
    sb = Storyboard(user_id=owner.id, title="Shared")
    db.add(sb)
    db.commit()
    db.refresh(sb)

    db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=collaborator.id, role=role))
    scene = Card(storyboard_id=sb.id, title="Scene", card_type=CardType.SCENE, position=1)
    db.add(scene)
    db.commit()
    db.refresh(scene)

    shot = Card(storyboard_id=sb.id, title="Shot", card_type=CardType.SHOT,
                parent_card_id=scene.id, position=1)
    character = Character(user_id=owner.id, storyboard_id=sb.id, name="Alice")
    db.add_all([shot, character])
    db.commit()
    db.refresh(shot)
    db.refresh(character)
    return sb, scene, shot, character


@pytest.fixture
def viewer_board(db, premium_user, test_user):
    """Storyboard owned by premium_user where test_user (auth_headers) is a VIEWER."""
    return _shared_storyboard(db, premium_user, test_user, CollaborationRole.VIEWER)


@pytest.fixture
def editor_board(db, premium_user, test_user):
    """Storyboard owned by premium_user where test_user (auth_headers) is an EDITOR."""
    return _shared_storyboard(db, premium_user, test_user, CollaborationRole.EDITOR)


def _write_requests(sb, scene, shot, character, location_id, prop_id):
    """Every storyboard write endpoint a viewer must be refused."""
    base = f"/api/storyboards/{sb.id}"
    return [
        ("post", f"{base}/cards", {"title": "New", "card_type": "scene"}),
        ("post", f"{base}/cards/insert", {"title": "New", "insert_after_card_id": scene.id}),
        ("put", f"{base}/cards/{shot.id}", {"title": "Changed"}),
        ("put", f"{base}/cards/{scene.id}/reorder", {"new_position": 1}),
        ("delete", f"{base}/cards/{shot.id}", None),
        ("post", f"{base}/cards/{shot.id}/images", {"image_url": "https://example.com/x.png"}),
        ("post", f"{base}/cards/{shot.id}/move", {"new_parent_card_id": scene.id, "new_position": 1}),
        ("put", f"{base}/scenes/reorder", {"scene_order": [scene.id]}),
        ("post", f"{base}/characters", {"name": "Bob"}),
        ("put", f"{base}/characters/{character.id}", {"name": "Alicia"}),
        ("delete", f"{base}/characters/{character.id}", None),
        ("post", f"{base}/cards/{shot.id}/cast", {"character_id": character.id}),
        ("delete", f"{base}/cards/{shot.id}/cast/{character.id}", None),
        ("post", f"{base}/cards/{shot.id}/locations", {"location_id": location_id}),
        ("delete", f"{base}/cards/{shot.id}/locations/{location_id}", None),
        ("post", f"{base}/cards/{shot.id}/props", {"prop_id": prop_id}),
        ("delete", f"{base}/cards/{shot.id}/props/{prop_id}", None),
    ]


class TestViewerIsReadOnly:
    """Viewers can read a shared storyboard but not change it."""

    def test_viewer_write_endpoints_forbidden(self, client, auth_headers, db, test_user, viewer_board):
        sb, scene, shot, character = viewer_board
        location = Location(user_id=test_user.id, name="Beach")
        prop = Prop(user_id=test_user.id, name="Umbrella")
        db.add_all([location, prop])
        db.commit()

        for method, url, body in _write_requests(sb, scene, shot, character, location.id, prop.id):
            kwargs = {"headers": auth_headers}
            if body is not None:
                kwargs["json"] = body
            response = getattr(client, method)(url, **kwargs)
            assert response.status_code == status.HTTP_403_FORBIDDEN, (method, url, response.text)

        # Nothing changed
        db.expire_all()
        assert db.query(Card).filter(Card.storyboard_id == sb.id).count() == 2
        assert db.get(Card, shot.id).title == "Shot"
        assert db.get(Character, character.id).name == "Alice"

    def test_viewer_can_read(self, client, auth_headers, viewer_board):
        sb, scene, shot, character = viewer_board
        base = f"/api/storyboards/{sb.id}"

        for url in [
            base,
            f"{base}/cards",
            f"{base}/cards/hierarchy",
            f"{base}/cards/{shot.id}",
            f"{base}/characters",
            f"{base}/cards/{shot.id}/cast",
        ]:
            response = client.get(url, headers=auth_headers)
            assert response.status_code == status.HTTP_200_OK, (url, response.text)


class TestEditorCanWrite:
    """Editors keep full write access."""

    def test_editor_can_create_update_delete_cards(self, client, auth_headers, editor_board):
        sb, scene, shot, character = editor_board
        base = f"/api/storyboards/{sb.id}/cards"

        response = client.post(base, headers=auth_headers, json={"title": "New", "card_type": "scene"})
        assert response.status_code == status.HTTP_201_CREATED

        response = client.put(f"{base}/{shot.id}", headers=auth_headers, json={"title": "Changed"})
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["title"] == "Changed"

        response = client.delete(f"{base}/{shot.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT

    def test_editor_can_manage_characters(self, client, auth_headers, editor_board):
        sb, scene, shot, character = editor_board
        base = f"/api/storyboards/{sb.id}/characters"

        response = client.put(f"{base}/{character.id}", headers=auth_headers, json={"name": "Alicia"})
        assert response.status_code == status.HTTP_200_OK

        response = client.post(f"/api/storyboards/{sb.id}/cards/{shot.id}/cast",
                               headers=auth_headers, json={"character_id": character.id})
        assert response.status_code == status.HTTP_201_CREATED
