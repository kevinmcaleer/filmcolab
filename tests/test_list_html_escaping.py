"""
Tests that the HTML list views escape user-controlled text (stored XSS).
"""
import pytest
from fastapi import status

from app.models import Storyboard, Card, CardType
from app.models.character import Character, CardCast
from app.models.production import Location, CardLocation, Prop, CardProp

PAYLOAD = '<img src=x onerror="alert(1)">'
ESCAPED = "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"


@pytest.fixture
def malicious_board(db, test_user):
    """Storyboard where every user-controlled field contains an HTML payload."""
    sb = Storyboard(user_id=test_user.id, title=PAYLOAD)
    db.add(sb)
    db.commit()
    db.refresh(sb)

    scene = Card(storyboard_id=sb.id, title=PAYLOAD, card_type=CardType.SCENE, position=1)
    db.add(scene)
    db.commit()
    shot = Card(storyboard_id=sb.id, title=PAYLOAD, card_type=CardType.SHOT,
                parent_card_id=scene.id, position=1, camera_direction=PAYLOAD, duration=5)
    character = Character(user_id=test_user.id, storyboard_id=sb.id, name=PAYLOAD)
    location = Location(user_id=test_user.id, name=PAYLOAD, address=PAYLOAD)
    prop = Prop(user_id=test_user.id, name=PAYLOAD, description=PAYLOAD)
    db.add_all([shot, character, location, prop])
    db.commit()

    db.add_all([
        CardCast(card_id=shot.id, character_id=character.id),
        CardLocation(card_id=shot.id, location_id=location.id),
        CardProp(card_id=shot.id, prop_id=prop.id, quantity=1),
    ])
    db.commit()
    return sb


@pytest.mark.parametrize("list_name", ["shots", "callsheet", "props", "locations"])
def test_list_html_escapes_user_content(client, auth_headers, malicious_board, list_name):
    response = client.get(
        f"/api/lists/storyboards/{malicious_board.id}/{list_name}?format=html",
        headers=auth_headers,
    )
    assert response.status_code == status.HTTP_200_OK
    assert "<img" not in response.text
    assert ESCAPED in response.text
