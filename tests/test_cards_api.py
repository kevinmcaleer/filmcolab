"""
Tests for card API endpoints.
"""
import pytest
from fastapi import status

from app.models import Storyboard, Card, CardImage, StoryboardCollaborator, CollaborationRole


class TestCardCreate:
    """Test card creation."""
    
    def test_create_card(self, client, auth_headers, db, test_user):
        """Test creating a card."""
        sb = Storyboard(user_id=test_user.id, title="Test Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=auth_headers,
            json={
                "title": "Coffee Shop Scene",
                "markdown_content": "INT. COFFEE SHOP - DAY\n\nA character sits alone.",
                "position": 1
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["title"] == "Coffee Shop Scene"
        assert data["markdown_content"] == "INT. COFFEE SHOP - DAY\n\nA character sits alone."
        assert data["position"] == 1
        assert data["storyboard_id"] == sb.id
    
    def test_create_card_auto_position(self, client, auth_headers, db, test_user):
        """Test creating card without specifying position (appends to end)."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create first card
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Content 1", position=1)
        db.add(card1)
        db.commit()
        
        # Create second card without position
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=auth_headers,
            json={"title": "Card 2", "markdown_content": "Content 2"}
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["position"] == 2
    
    def test_free_user_card_limit(self, client, auth_headers, db, test_user):
        """Test that free user is limited to 100 cards per storyboard."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 100 cards
        for i in range(100):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
        db.commit()
        
        # Try to create 101st card (should fail)
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=auth_headers,
            json={"title": "Card 101"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert "Free account limited to 100 cards" in response.json()["detail"]
    
    def test_premium_user_card_limit(self, client, premium_auth_headers, db, premium_user):
        """Test that premium user is limited to 1000 cards per storyboard."""
        sb = Storyboard(user_id=premium_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 1000 cards
        for i in range(1000):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
        db.commit()
        
        # Try to create 1001st card (should fail)
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=premium_auth_headers,
            json={"title": "Card 1001"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert "Premium account limited to 1000 cards" in response.json()["detail"]
    
    def test_pro_user_unlimited_cards(self, client, pro_auth_headers, db, pro_user):
        """Test that pro user has no card limit."""
        sb = Storyboard(user_id=pro_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 1001 cards (more than premium limit)
        for i in range(1001):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
        db.commit()
        
        # Create another card (should succeed)
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=pro_auth_headers,
            json={"title": "Card 1002"}
        )
        
        assert response.status_code == status.HTTP_201_CREATED
    
    def _shared_board(self, db, owner, editor, cards):
        sb = Storyboard(user_id=owner.id, title="Shared")
        db.add(sb)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=editor.id, role=CollaborationRole.EDITOR))
        db.add_all(Card(storyboard_id=sb.id, title=f"Card {i}", markdown_content="", position=i)
                   for i in range(1, cards + 1))
        db.commit()
        return sb

    def test_pro_editor_gets_the_free_owners_limit(self, client, pro_auth_headers, db, test_user, pro_user):
        """The limit follows the owner's plan, not the editor's (#67)."""
        sb = self._shared_board(db, owner=test_user, editor=pro_user, cards=100)
        response = client.post(f"/api/storyboards/{sb.id}/cards", headers=pro_auth_headers, json={"title": "One more"})
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert "owner" in response.json()["detail"]

    def test_free_editor_is_not_limited_on_a_pro_owners_board(self, client, auth_headers, db, test_user, pro_user):
        sb = self._shared_board(db, owner=pro_user, editor=test_user, cards=100)
        response = client.post(f"/api/storyboards/{sb.id}/cards", headers=auth_headers, json={"title": "One more"})
        assert response.status_code == status.HTTP_201_CREATED

    def test_create_card_no_access(self, client, auth_headers, db, premium_user):
        """Test creating card in storyboard user doesn't have access to."""
        sb = Storyboard(user_id=premium_user.id, title="Other's Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/cards",
            headers=auth_headers,
            json={"title": "Card"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCardInsert:
    """Test inserting cards after specific cards."""
    
    def test_insert_card_middle(self, client, auth_headers, db, test_user):
        """Test inserting card after first card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create cards at positions 1, 2, 3
        cards = []
        for i in range(3):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
            cards.append(card)
        db.commit()
        for card in cards:
            db.refresh(card)
        
        # Insert new card after first card
        response = client.post(
            f"/api/storyboards/{sb.id}/cards/insert",
            headers=auth_headers,
            json={
                "title": "Inserted Card",
                "insert_after_card_id": cards[0].id
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        
        # Refresh the session to see changes from the API
        db.expire_all()
        
        # Check all card positions
        all_cards = db.query(Card).filter(Card.storyboard_id == sb.id).order_by(Card.position).all()
        assert len(all_cards) == 4
        assert all_cards[0].position == 1
        assert all_cards[1].position == 2
        assert all_cards[1].title == "Inserted Card"
        assert all_cards[2].position == 3
        assert all_cards[3].position == 4
    
    def test_insert_card_beginning(self, client, auth_headers, db, test_user):
        """Test inserting card after creating a first card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create first card
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Card 1", position=1)
        db.add(card1)
        db.commit()
        db.refresh(card1)
        
        # Create more cards
        for i in range(2, 4):
            card = Card(storyboard_id=sb.id, title=f"Card {i}", markdown_content=f"Card {i}", position=i)
            db.add(card)
        db.commit()
        
        # Insert after first card
        response = client.post(
            f"/api/storyboards/{sb.id}/cards/insert",
            headers=auth_headers,
            json={"title": "After First", "insert_after_card_id": card1.id}
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        
        # Check positions
        cards = db.query(Card).filter(Card.storyboard_id == sb.id).order_by(Card.position).all()
        assert cards[1].title == "After First"
        assert cards[1].position == 2
    
    def test_insert_card_end(self, client, auth_headers, db, test_user):
        """Test inserting card at end."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 3 cards
        cards = []
        for i in range(3):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
            cards.append(card)
        db.commit()
        for card in cards:
            db.refresh(card)
        
        # Insert after last card
        response = client.post(
            f"/api/storyboards/{sb.id}/cards/insert",
            headers=auth_headers,
            json={"title": "Last Card", "insert_after_card_id": cards[2].id}
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["position"] == 4


class TestCardList:
    """Test listing cards."""
    
    def test_list_empty_cards(self, client, auth_headers, db, test_user):
        """Test listing when storyboard has no cards."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.get(f"/api/storyboards/{sb.id}/cards", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] == 0
        assert data["cards"] == []
    
    def test_list_cards_ordered_by_position(self, client, auth_headers, db, test_user):
        """Test that cards are returned in position order."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create cards out of order
        card3 = Card(storyboard_id=sb.id, title="Card 3", markdown_content="Card 3", position=3)
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Card 1", position=1)
        card2 = Card(storyboard_id=sb.id, title="Card 2", markdown_content="Card 2", position=2)
        db.add_all([card3, card1, card2])
        db.commit()
        
        response = client.get(f"/api/storyboards/{sb.id}/cards", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert len(data["cards"]) == 3
        assert data["cards"][0]["title"] == "Card 1"
        assert data["cards"][1]["title"] == "Card 2"
        assert data["cards"][2]["title"] == "Card 3"
    
    def test_list_cards_pagination(self, client, auth_headers, db, test_user):
        """Test card listing with pagination."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 10 cards
        for i in range(10):
            card = Card(storyboard_id=sb.id, title=f"Card {i+1}", markdown_content=f"Card {i+1}", position=i+1)
            db.add(card)
        db.commit()
        
        # Get page 2 with 3 items per page
        response = client.get(
            f"/api/storyboards/{sb.id}/cards?page=2&page_size=3",
            headers=auth_headers
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] == 10
        assert len(data["cards"]) == 3
        assert data["page"] == 2
        assert data["page_size"] == 3
        assert data["cards"][0]["title"] == "Card 4"

    def test_list_cards_past_the_last_page_is_empty(self, client, auth_headers, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.add_all(Card(storyboard_id=sb.id, title=f"Card {i}", markdown_content="", position=i) for i in range(1, 4))
        db.commit()
        data = client.get(f"/api/storyboards/{sb.id}/cards?page=5&page_size=2", headers=auth_headers).json()
        assert data["total"] == 3 and data["cards"] == []

    def test_list_cards_rejects_a_page_size_over_100(self, client, auth_headers, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        response = client.get(f"/api/storyboards/{sb.id}/cards?page_size=101", headers=auth_headers)
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


class TestCardGet:
    """Test getting a single card."""
    
    def test_get_card(self, client, auth_headers, db, test_user):
        """Test getting a card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Test Card", markdown_content="Test Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.get(f"/api/storyboards/{sb.id}/cards/{card.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["id"] == card.id
        assert data["title"] == "Test Card"
    
    def test_get_nonexistent_card(self, client, auth_headers):
        """Test getting nonexistent card."""
        response = client.get("/api/cards/99999", headers=auth_headers)
        
        assert response.status_code == status.HTTP_404_NOT_FOUND
    
    def test_get_card_no_access(self, client, auth_headers, db, premium_user):
        """Test getting card from storyboard user doesn't have access to."""
        sb = Storyboard(user_id=premium_user.id, title="Other's Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Card", markdown_content="Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.get(f"/api/storyboards/{sb.id}/cards/{card.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCardUpdate:
    """Test updating cards."""
    
    def test_update_card_content(self, client, auth_headers, db, test_user):
        """Test updating card content."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Original", markdown_content="Original", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.put(
            f"/api/storyboards/{sb.id}/cards/{card.id}",
            headers=auth_headers,
            json={"title": "Updated Content"}
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["title"] == "Updated Content"
    
    def test_update_card_creates_version(self, client, auth_headers, db, test_user):
        """Test that updating card creates a version."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Original", markdown_content="Original", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.put(
            f"/api/storyboards/{sb.id}/cards/{card.id}",
            headers=auth_headers,
            json={"title": "Updated"}
        )
        
        assert response.status_code == status.HTTP_200_OK
    
    def test_viewer_cannot_update(self, client, auth_headers, db, test_user, premium_user):
        """Test that viewer role cannot update cards."""
        
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add as viewer
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.VIEWER
        )
        db.add(collab)
        db.commit()
        
        card = Card(storyboard_id=sb.id, title="Original", markdown_content="Original", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.put(
            f"/api/storyboards/{sb.id}/cards/{card.id}",
            headers=auth_headers,
            json={"title": "Updated"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCardReorder:
    """Test reordering cards."""
    
    def test_reorder_card(self, client, auth_headers, db, test_user):
        """Test reordering a single card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 3 cards
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Card 1", position=1)
        card2 = Card(storyboard_id=sb.id, title="Card 2", markdown_content="Card 2", position=2)
        card3 = Card(storyboard_id=sb.id, title="Card 3", markdown_content="Card 3", position=3)
        db.add_all([card1, card2, card3])
        db.commit()
        db.refresh(card1)
        db.refresh(card2)
        db.refresh(card3)
        
        # Move card3 to position 1 (should become [3, 1, 2])
        response = client.put(
            f"/api/storyboards/{sb.id}/cards/{card3.id}/reorder",
            headers=auth_headers,
            json={"new_position": 1}
        )
        
        assert response.status_code == status.HTTP_200_OK
        
        # Check new positions
        cards = db.query(Card).filter(Card.storyboard_id == sb.id).order_by(Card.position).all()
        assert cards[0].id == card3.id
        assert cards[1].id == card1.id
        assert cards[2].id == card2.id
    
    def test_reorder_invalid_position(self, client, auth_headers, db, test_user):
        """Test reordering with invalid position."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Card 1", position=1)
        card2 = Card(storyboard_id=sb.id, title="Card 2", markdown_content="Card 2", position=2)
        db.add_all([card1, card2])
        db.commit()
        db.refresh(card1)
        
        # Try to move to position 10 (too high)
        response = client.put(
            f"/api/storyboards/{sb.id}/cards/{card1.id}/reorder",
            headers=auth_headers,
            json={"new_position": 10}
        )
        
        assert response.status_code == status.HTTP_400_BAD_REQUEST


class TestCardDelete:
    """Test deleting cards."""
    
    def test_delete_card(self, client, auth_headers, db, test_user):
        """Test deleting a card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="To Delete", markdown_content="To Delete", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.delete(f"/api/storyboards/{sb.id}/cards/{card.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_204_NO_CONTENT
        
        # Verify deleted
        deleted = db.query(Card).filter(Card.id == card.id).first()
        assert deleted is None
    
    def test_delete_card_adjusts_positions(self, client, auth_headers, db, test_user):
        """Test that deleting card adjusts positions of subsequent cards."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Create 3 cards
        card1 = Card(storyboard_id=sb.id, title="Card 1", markdown_content="Card 1", position=1)
        card2 = Card(storyboard_id=sb.id, title="Card 2", markdown_content="Card 2", position=2)
        card3 = Card(storyboard_id=sb.id, title="Card 3", markdown_content="Card 3", position=3)
        db.add_all([card1, card2, card3])
        db.commit()
        db.refresh(card2)
        
        # Delete middle card
        client.delete(f"/api/storyboards/{sb.id}/cards/{card2.id}", headers=auth_headers)
        
        # Check positions adjusted
        cards = db.query(Card).filter(Card.storyboard_id == sb.id).order_by(Card.position).all()
        assert len(cards) == 2
        assert cards[0].position == 1
        assert cards[1].position == 2
    
    def test_viewer_cannot_delete(self, client, auth_headers, db, test_user, premium_user):
        """Test that viewer cannot delete cards."""
        
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add as viewer
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.VIEWER
        )
        db.add(collab)
        db.commit()
        
        card = Card(storyboard_id=sb.id, title="Card", markdown_content="Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.delete(f"/api/storyboards/{sb.id}/cards/{card.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCardImages:
    """Test card image management."""
    
    def test_add_image_to_card(self, client, auth_headers, db, test_user):
        """Test adding an image to a card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Card", markdown_content="Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/cards/{card.id}/images",
            headers=auth_headers,
            json={
                "image_url": "https://example.com/image.jpg",
                "is_placeholder": False
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["image_url"] == "https://example.com/image.jpg"
        assert data["is_placeholder"] is False
    
    def test_add_placeholder_image(self, client, auth_headers, db, test_user):
        """Test adding a placeholder image."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Card", markdown_content="Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/cards/{card.id}/images",
            headers=auth_headers,
            json={
                "image_url": "https://placeholder.com/placeholder.jpg",
                "is_placeholder": True,
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["is_placeholder"] is True
    
    def test_list_card_images(self, client, auth_headers, db, test_user):
        """Test listing images for a card."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        card = Card(storyboard_id=sb.id, title="Card", markdown_content="Card", position=1)
        db.add(card)
        db.commit()
        db.refresh(card)
        
        # Add images
        img1 = CardImage(card_id=card.id, image_url="https://example.com/1.jpg")
        img2 = CardImage(card_id=card.id, image_url="https://example.com/2.jpg")
        db.add_all([img1, img2])
        db.commit()
        
        response = client.get(f"/api/storyboards/{sb.id}/cards/{card.id}/images", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert len(data) == 2


class TestCardImageAccess:
    """Card images are reached only through the card's own storyboard (#61)."""

    def _boards(self, db, test_user, premium_user):
        mine = Storyboard(user_id=test_user.id, title="Mine")
        theirs = Storyboard(user_id=premium_user.id, title="Theirs")
        db.add_all([mine, theirs])
        db.commit()
        their_card = Card(storyboard_id=theirs.id, title="Secret", markdown_content="", position=1)
        my_card = Card(storyboard_id=mine.id, title="Card", markdown_content="", position=1)
        db.add_all([their_card, my_card])
        db.commit()
        db.add(CardImage(card_id=their_card.id, image_url="https://example.com/secret.jpg"))
        db.commit()
        return mine, my_card, their_card

    def test_another_storyboards_card_images_are_not_listed(self, client, auth_headers, db, test_user, premium_user):
        mine, _, their_card = self._boards(db, test_user, premium_user)
        response = client.get(f"/api/storyboards/{mine.id}/cards/{their_card.id}/images", headers=auth_headers)
        assert response.status_code == status.HTTP_404_NOT_FOUND

    @pytest.mark.parametrize("url", ["javascript:alert(1)", "data:text/html,hi", "//evil.example/x.png", "x" * 10])
    def test_image_url_must_be_web_or_app_path(self, client, auth_headers, db, test_user, premium_user, url):
        mine, my_card, _ = self._boards(db, test_user, premium_user)
        response = client.post(f"/api/storyboards/{mine.id}/cards/{my_card.id}/images",
                               headers=auth_headers, json={"image_url": url})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_an_app_path_is_accepted(self, client, auth_headers, db, test_user, premium_user):
        mine, my_card, _ = self._boards(db, test_user, premium_user)
        response = client.post(f"/api/storyboards/{mine.id}/cards/{my_card.id}/images",
                               headers=auth_headers, json={"image_url": "/uploads/shot.png"})
        assert response.status_code == status.HTTP_201_CREATED
