"""
Tests that deleting parents removes dependent rows instead of failing with IntegrityError.
"""
from fastapi import status

from app.models import (
    Storyboard, Card, CardType, CardImage, StoryboardCollaborator, CollaborationRole
)
from app.models.character import Character, CardCast
from app.models.comment import Comment
from app.models.production import Location, CardLocation, Prop, CardProp


def _storyboard_with_content(db, user, collaborator=None):
    """Storyboard with a scene, a shot, an image, cast/location/prop assignments and a comment."""
    sb = Storyboard(user_id=user.id, title="Full")
    db.add(sb)
    db.commit()
    db.refresh(sb)

    scene = Card(storyboard_id=sb.id, title="Scene", card_type=CardType.SCENE, position=1)
    db.add(scene)
    db.commit()
    db.refresh(scene)

    shot = Card(storyboard_id=sb.id, title="Shot", card_type=CardType.SHOT,
                parent_card_id=scene.id, position=1)
    character = Character(user_id=user.id, storyboard_id=sb.id, name="Alice")
    location = Location(user_id=user.id, name="Beach")
    prop = Prop(user_id=user.id, name="Umbrella")
    db.add_all([shot, character, location, prop])
    db.commit()

    db.add_all([
        CardImage(card_id=shot.id, image_url="https://example.com/x.png"),
        CardCast(card_id=shot.id, character_id=character.id),
        CardLocation(card_id=shot.id, location_id=location.id),
        CardProp(card_id=shot.id, prop_id=prop.id, quantity=1),
        Comment(storyboard_id=sb.id, user_id=user.id, content="Nice"),
    ])
    if collaborator:
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=collaborator.id,
                                      role=CollaborationRole.EDITOR))
    db.commit()
    return sb, scene, shot, character, location, prop


class TestStoryboardDelete:

    def test_delete_storyboard_with_content(self, client, auth_headers, db, test_user, premium_user):
        sb, scene, shot, character, location, prop = _storyboard_with_content(db, test_user, premium_user)

        response = client.delete(f"/api/storyboards/{sb.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT

        db.expire_all()
        assert db.query(Card).count() == 0
        assert db.query(CardImage).count() == 0
        assert db.query(CardCast).count() == 0
        assert db.query(CardLocation).count() == 0
        assert db.query(CardProp).count() == 0
        assert db.query(Character).count() == 0
        assert db.query(Comment).count() == 0
        assert db.query(StoryboardCollaborator).count() == 0
        # Locations and props belong to the user, not the storyboard
        assert db.query(Location).count() == 1
        assert db.query(Prop).count() == 1


class TestCardDelete:

    def test_delete_scene_deletes_its_shots(self, client, auth_headers, db, test_user):
        sb, scene, shot, *_ = _storyboard_with_content(db, test_user)

        response = client.delete(f"/api/storyboards/{sb.id}/cards/{scene.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT

        db.expire_all()
        assert db.query(Card).filter(Card.storyboard_id == sb.id).count() == 0
        assert db.query(CardImage).count() == 0

    def test_delete_shot_with_image_and_metadata(self, client, auth_headers, db, test_user):
        sb, scene, shot, character, location, prop = _storyboard_with_content(db, test_user)

        response = client.delete(f"/api/storyboards/{sb.id}/cards/{shot.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT

        db.expire_all()
        assert db.get(Card, scene.id) is not None
        assert db.query(CardImage).count() == 0
        assert db.query(CardCast).count() == 0
        # The character/location/prop themselves survive
        assert db.get(Character, character.id) is not None
        assert db.get(Location, location.id) is not None
        assert db.get(Prop, prop.id) is not None


class TestAssignedMetadataDelete:
    """Deleting a location/prop/character that is assigned to a card removes the assignment."""

    def test_delete_assigned_location(self, client, auth_headers, db, test_user):
        *_, location, _prop = _storyboard_with_content(db, test_user)

        response = client.delete(f"/api/locations/{location.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT
        db.expire_all()
        assert db.query(CardLocation).count() == 0

    def test_delete_assigned_prop(self, client, auth_headers, db, test_user):
        *_, prop = _storyboard_with_content(db, test_user)

        response = client.delete(f"/api/props/{prop.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT
        db.expire_all()
        assert db.query(CardProp).count() == 0

    def test_delete_assigned_character(self, client, auth_headers, db, test_user):
        sb, scene, shot, character, *_ = _storyboard_with_content(db, test_user)

        response = client.delete(f"/api/storyboards/{sb.id}/characters/{character.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT
        db.expire_all()
        assert db.query(CardCast).count() == 0
