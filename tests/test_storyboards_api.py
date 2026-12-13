"""
Tests for storyboard API endpoints.
"""
import pytest
from fastapi import status

from app.models import Storyboard, StoryboardCollaborator, CollaborationRole


class TestStoryboardCreate:
    """Test storyboard creation."""
    
    def test_create_storyboard(self, client, auth_headers):
        """Test creating a storyboard."""
        response = client.post(
            "/api/storyboards",
            headers=auth_headers,
            json={
                "title": "My Test Storyboard",
                "description": "A test storyboard",
                "is_public": False
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["title"] == "My Test Storyboard"
        assert data["description"] == "A test storyboard"
        assert data["is_public"] is False
        assert "id" in data
        assert "user_id" in data
    
    def test_create_storyboard_minimal(self, client, auth_headers):
        """Test creating storyboard with minimal data."""
        response = client.post(
            "/api/storyboards",
            headers=auth_headers,
            json={"title": "Minimal Storyboard"}
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["title"] == "Minimal Storyboard"
        assert data["is_public"] is False
    
    def test_create_storyboard_no_auth(self, client):
        """Test creating storyboard without authentication."""
        response = client.post(
            "/api/storyboards",
            json={"title": "Test"}
        )
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
    
    def test_free_user_limit_one_storyboard(self, client, auth_headers, db):
        """Test that free user can only create 1 storyboard."""
        # Create first storyboard
        response1 = client.post(
            "/api/storyboards",
            headers=auth_headers,
            json={"title": "First Storyboard"}
        )
        assert response1.status_code == status.HTTP_201_CREATED
        
        # Try to create second storyboard (should fail)
        response2 = client.post(
            "/api/storyboards",
            headers=auth_headers,
            json={"title": "Second Storyboard"}
        )
        assert response2.status_code == status.HTTP_403_FORBIDDEN
        assert "Free account limited" in response2.json()["detail"]
    
    def test_premium_user_multiple_storyboards(self, client, premium_auth_headers):
        """Test that premium user can create multiple storyboards."""
        # Create first storyboard
        response1 = client.post(
            "/api/storyboards",
            headers=premium_auth_headers,
            json={"title": "First Storyboard"}
        )
        assert response1.status_code == status.HTTP_201_CREATED
        
        # Create second storyboard (should succeed)
        response2 = client.post(
            "/api/storyboards",
            headers=premium_auth_headers,
            json={"title": "Second Storyboard"}
        )
        assert response2.status_code == status.HTTP_201_CREATED


class TestStoryboardList:
    """Test listing storyboards."""
    
    def test_list_empty_storyboards(self, client, auth_headers):
        """Test listing when user has no storyboards."""
        response = client.get("/api/storyboards", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] == 0
        assert data["storyboards"] == []
        assert data["page"] == 1
    
    def test_list_user_storyboards(self, client, auth_headers, db, test_user):
        """Test listing user's storyboards."""
        # Create storyboards
        sb1 = Storyboard(user_id=test_user.id, title="Storyboard 1")
        sb2 = Storyboard(user_id=test_user.id, title="Storyboard 2")
        db.add_all([sb1, sb2])
        db.commit()
        
        response = client.get("/api/storyboards", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] == 2
        assert len(data["storyboards"]) == 2
    
    def test_list_pagination(self, client, auth_headers, db, test_user):
        """Test pagination."""
        # Create 5 storyboards
        for i in range(5):
            sb = Storyboard(user_id=test_user.id, title=f"Storyboard {i}")
            db.add(sb)
        db.commit()
        
        # Get first page (2 items)
        response = client.get(
            "/api/storyboards?page=1&page_size=2",
            headers=auth_headers
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] == 5
        assert len(data["storyboards"]) == 2
        assert data["page"] == 1
        assert data["page_size"] == 2
    
    def test_list_includes_collaborations(self, client, auth_headers, db, test_user, premium_user):
        """Test that list includes storyboards user collaborates on."""
        # Create storyboard owned by premium user
        sb = Storyboard(user_id=premium_user.id, title="Shared Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add test_user as collaborator
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.EDITOR,
            invited_by=premium_user.id
        )
        db.add(collab)
        db.commit()
        
        response = client.get("/api/storyboards", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["total"] >= 1
        titles = [s["title"] for s in data["storyboards"]]
        assert "Shared Storyboard" in titles


class TestStoryboardGet:
    """Test getting a single storyboard."""
    
    def test_get_own_storyboard(self, client, auth_headers, db, test_user):
        """Test getting user's own storyboard."""
        sb = Storyboard(user_id=test_user.id, title="My Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.get(f"/api/storyboards/{sb.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["id"] == sb.id
        assert data["title"] == "My Storyboard"
    
    def test_get_nonexistent_storyboard(self, client, auth_headers):
        """Test getting nonexistent storyboard."""
        response = client.get("/api/storyboards/99999", headers=auth_headers)
        
        assert response.status_code == status.HTTP_404_NOT_FOUND
    
    def test_get_other_users_storyboard(self, client, auth_headers, db, premium_user):
        """Test getting another user's storyboard (no access)."""
        sb = Storyboard(user_id=premium_user.id, title="Other's Storyboard")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.get(f"/api/storyboards/{sb.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestStoryboardUpdate:
    """Test updating storyboards."""
    
    def test_update_own_storyboard(self, client, auth_headers, db, test_user):
        """Test updating user's own storyboard."""
        sb = Storyboard(user_id=test_user.id, title="Original Title")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.put(
            f"/api/storyboards/{sb.id}",
            headers=auth_headers,
            json={
                "title": "Updated Title",
                "description": "New description"
            }
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["title"] == "Updated Title"
        assert data["description"] == "New description"
    
    def test_update_partial(self, client, auth_headers, db, test_user):
        """Test partial update of storyboard."""
        sb = Storyboard(
            user_id=test_user.id,
            title="Original",
            description="Original desc"
        )
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.put(
            f"/api/storyboards/{sb.id}",
            headers=auth_headers,
            json={"title": "New Title"}
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["title"] == "New Title"
        assert data["description"] == "Original desc"
    
    def test_update_notes(self, client, auth_headers, db, test_user):
        """Test saving and retrieving storyboard notes."""
        sb = Storyboard(user_id=test_user.id, title="Notes Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)

        # Save notes
        response = client.put(
            f"/api/storyboards/{sb.id}",
            headers=auth_headers,
            json={"notes": "Remember to add lighting cues\nCheck actor availability"}
        )

        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["notes"] == "Remember to add lighting cues\nCheck actor availability"

        # Verify notes persist on GET
        response = client.get(f"/api/storyboards/{sb.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["notes"] == "Remember to add lighting cues\nCheck actor availability"

    def test_collaborator_cannot_update(self, client, auth_headers, db, test_user, premium_user):
        """Test that collaborator (non-owner) cannot update."""
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add as collaborator
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.EDITOR
        )
        db.add(collab)
        db.commit()
        
        response = client.put(
            f"/api/storyboards/{sb.id}",
            headers=auth_headers,
            json={"title": "Updated"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestStoryboardDelete:
    """Test deleting storyboards."""
    
    def test_delete_own_storyboard(self, client, auth_headers, db, test_user):
        """Test deleting user's own storyboard."""
        sb = Storyboard(user_id=test_user.id, title="To Delete")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.delete(f"/api/storyboards/{sb.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_204_NO_CONTENT
        
        # Verify deleted
        deleted = db.query(Storyboard).filter(Storyboard.id == sb.id).first()
        assert deleted is None
    
    def test_collaborator_cannot_delete(self, client, auth_headers, db, test_user, premium_user):
        """Test that collaborator cannot delete."""
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add as collaborator
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.EDITOR
        )
        db.add(collab)
        db.commit()
        
        response = client.delete(f"/api/storyboards/{sb.id}", headers=auth_headers)
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestCollaborators:
    """Test collaborator management."""
    
    def test_add_collaborator(self, client, auth_headers, db, test_user, premium_user):
        """Test adding a collaborator."""
        sb = Storyboard(user_id=test_user.id, title="Collaborative")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers,
            json={
                "username": "premiumuser",
                "role": "editor"
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["user_id"] == premium_user.id
        assert data["role"] == "editor"
    
    def test_add_collaborator_nonexistent_user(self, client, auth_headers, db, test_user):
        """Test adding nonexistent user as collaborator."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        response = client.post(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers,
            json={
                "username": "nonexistent",
                "role": "viewer"
            }
        )
        
        assert response.status_code == status.HTTP_404_NOT_FOUND
    
    def test_add_duplicate_collaborator(self, client, auth_headers, db, test_user, premium_user):
        """Test adding same user as collaborator twice."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add first time
        client.post(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers,
            json={"username": "premiumuser", "role": "editor"}
        )
        
        # Try to add again
        response = client.post(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers,
            json={"username": "premiumuser", "role": "viewer"}
        )
        
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "already a collaborator" in response.json()["detail"]
    
    def test_list_collaborators(self, client, auth_headers, db, test_user, premium_user):
        """Test listing collaborators."""
        sb = Storyboard(user_id=test_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add collaborator
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=premium_user.id,
            role=CollaborationRole.VIEWER
        )
        db.add(collab)
        db.commit()
        
        response = client.get(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert [(c["user_id"], c["role"]) for c in data] == [(test_user.id, "owner"), (premium_user.id, "viewer")]
    
    def test_non_owner_cannot_add_collaborator(self, client, auth_headers, db, test_user, premium_user, pro_user):
        """Test that non-owner cannot add collaborators."""
        sb = Storyboard(user_id=premium_user.id, title="Test")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        
        # Add test_user as collaborator (not owner)
        collab = StoryboardCollaborator(
            storyboard_id=sb.id,
            user_id=test_user.id,
            role=CollaborationRole.EDITOR
        )
        db.add(collab)
        db.commit()
        
        # Try to add another collaborator
        response = client.post(
            f"/api/storyboards/{sb.id}/collaborators",
            headers=auth_headers,
            json={"username": "prouser", "role": "viewer"}
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestStoryboardRole:
    """The API says what the current user may do with each storyboard."""

    @pytest.fixture
    def boards(self, db, test_user, premium_user):
        owned = Storyboard(user_id=test_user.id, title="Mine")
        edited = Storyboard(user_id=premium_user.id, title="Edited")
        viewed = Storyboard(user_id=premium_user.id, title="Viewed")
        db.add_all([owned, edited, viewed])
        db.commit()
        for sb, role in [(edited, CollaborationRole.EDITOR), (viewed, CollaborationRole.VIEWER)]:
            db.add(StoryboardCollaborator(
                storyboard_id=sb.id, user_id=test_user.id, role=role, invited_by=premium_user.id
            ))
        db.commit()
        return owned, edited, viewed

    def test_list_returns_each_role(self, client, auth_headers, boards):
        data = client.get("/api/storyboards", headers=auth_headers).json()
        roles = {s["title"]: s["role"] for s in data["storyboards"]}
        assert roles == {"Mine": "owner", "Edited": "editor", "Viewed": "viewer"}

    def test_get_returns_the_role(self, client, auth_headers, boards):
        owned, edited, _ = boards
        assert client.get(f"/api/storyboards/{owned.id}", headers=auth_headers).json()["role"] == "owner"
        assert client.get(f"/api/storyboards/{edited.id}", headers=auth_headers).json()["role"] == "editor"

    def test_rename_returns_the_owner_role(self, client, auth_headers, boards):
        owned = boards[0]
        response = client.put(f"/api/storyboards/{owned.id}", headers=auth_headers, json={"title": "Renamed"})
        assert response.status_code == status.HTTP_200_OK
        assert (response.json()["title"], response.json()["role"]) == ("Renamed", "owner")

    def test_collaborators_cannot_rename_or_delete(self, client, auth_headers, boards):
        edited = boards[1]
        assert client.put(f"/api/storyboards/{edited.id}", headers=auth_headers, json={"title": "X"}).status_code == 403
        assert client.delete(f"/api/storyboards/{edited.id}", headers=auth_headers).status_code == 403


class TestStoryboardArchive:
    """Owners can archive a storyboard to hide it from the default list."""

    @pytest.fixture
    def board(self, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Old project")
        db.add(sb)
        db.commit()
        db.refresh(sb)
        return sb

    def titles(self, client, headers, query=""):
        return [s["title"] for s in client.get(f"/api/storyboards{query}", headers=headers).json()["storyboards"]]

    def test_archive_hides_it_from_the_default_list(self, client, auth_headers, board):
        response = client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["archived_at"] is not None
        assert "Old project" not in self.titles(client, auth_headers)
        assert "Old project" in self.titles(client, auth_headers, "?include_archived=true")

    def test_archived_storyboards_still_open_by_id(self, client, auth_headers, board):
        client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers)
        response = client.get(f"/api/storyboards/{board.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["archived_at"] is not None

    def test_unarchive_restores_it(self, client, auth_headers, board):
        client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers)
        response = client.post(f"/api/storyboards/{board.id}/unarchive", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["archived_at"] is None
        assert "Old project" in self.titles(client, auth_headers)

    def test_archiving_twice_keeps_the_first_time(self, client, auth_headers, board):
        first = client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers).json()["archived_at"]
        second = client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers).json()["archived_at"]
        assert first == second

    def test_only_the_owner_can_archive(self, client, db, premium_auth_headers, premium_user, test_user, board):
        db.add(StoryboardCollaborator(
            storyboard_id=board.id, user_id=premium_user.id, role=CollaborationRole.EDITOR, invited_by=test_user.id
        ))
        db.commit()
        for action in ["archive", "unarchive"]:
            response = client.post(f"/api/storyboards/{board.id}/{action}", headers=premium_auth_headers)
            assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_collaborators_see_it_under_show_archived(self, client, db, auth_headers, premium_auth_headers, premium_user, test_user, board):
        db.add(StoryboardCollaborator(
            storyboard_id=board.id, user_id=premium_user.id, role=CollaborationRole.VIEWER, invited_by=test_user.id
        ))
        db.commit()
        client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers)
        assert "Old project" not in self.titles(client, premium_auth_headers)
        assert "Old project" in self.titles(client, premium_auth_headers, "?include_archived=true")

    def test_archived_storyboards_still_count_towards_the_plan_limit(self, client, auth_headers, board):
        client.post(f"/api/storyboards/{board.id}/archive", headers=auth_headers)
        plan = client.get("/api/storyboards", headers=auth_headers).json()["plan"]
        assert plan["storyboard_count"] == 1


class TestProjectTileSummaries:
    """The list says what each project tile shows: scenes, shots, running time and last edit."""

    def _project(self, db, user):
        from app.models import Card, CardType
        storyboard = Storyboard(user_id=user.id, title="Robot arm")
        db.add(storyboard)
        db.commit()
        scenes = [Card(storyboard_id=storyboard.id, card_type=CardType.SCENE, title=f"Scene {n}", position=n)
                  for n in range(2)]
        db.add_all(scenes)
        db.commit()
        db.add_all([
            Card(storyboard_id=storyboard.id, card_type=CardType.SHOT, title="A", position=0,
                 parent_card_id=scenes[0].id, duration=14),
            Card(storyboard_id=storyboard.id, card_type=CardType.SHOT, title="B", position=1,
                 parent_card_id=scenes[0].id, duration=15),
            Card(storyboard_id=storyboard.id, card_type=CardType.SHOT, title="C", position=0,
                 parent_card_id=scenes[1].id),
            Card(storyboard_id=storyboard.id, card_type=CardType.NOTE, title="Note", position=1,
                 parent_card_id=scenes[1].id, duration=99),
        ])
        db.commit()
        return storyboard

    def test_list_counts_shots_per_scene_and_running_time(self, client, auth_headers, db, test_user):
        self._project(db, test_user)
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["scene_shots"] == [2, 1]
        # A shot with no duration counts as 3 seconds; notes take no time
        assert listed["duration_seconds"] == 14 + 15 + 3
        assert listed["edited_at"] >= listed["updated_at"]

    def test_an_empty_project_has_no_scenes(self, client, auth_headers, db, test_user):
        db.add(Storyboard(user_id=test_user.id, title="Empty"))
        db.commit()
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["scene_shots"] == []
        assert listed["duration_seconds"] == 0
        assert listed["edited_at"] == listed["updated_at"]

    def test_a_shot_outside_any_scene_still_counts(self, client, auth_headers, db, test_user):
        from app.models import Card, CardType
        storyboard = Storyboard(user_id=test_user.id, title="Loose")
        db.add(storyboard)
        db.commit()
        db.add(Card(storyboard_id=storyboard.id, card_type=CardType.SHOT, title="A", position=0, duration=5))
        db.commit()
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"][0]
        assert listed["scene_shots"] == [1]
        assert listed["duration_seconds"] == 5

    def test_one_project_does_not_carry_the_summary(self, client, auth_headers, db, test_user):
        storyboard = self._project(db, test_user)
        fetched = client.get(f"/api/storyboards/{storyboard.id}", headers=auth_headers).json()
        assert fetched["scene_shots"] is None


def test_peeking_at_a_project_does_not_count_as_opening_it(client, auth_headers, db):
    """The projects page reads a project while the pointer is on its tile (issue #471)."""
    from datetime import datetime, timezone
    from app.models import Storyboard
    created = client.post("/api/storyboards", json={"title": "Peeked"}, headers=auth_headers).json()
    long_ago = datetime(2020, 1, 1, tzinfo=timezone.utc)
    db.query(Storyboard).filter(Storyboard.id == created["id"]).update({"last_accessed_at": long_ago})
    db.commit()

    assert client.get(f"/api/storyboards/{created['id']}?peek=true", headers=auth_headers).status_code == 200
    db.expire_all()
    assert db.get(Storyboard, created["id"]).last_accessed_at.year == 2020

    assert client.get(f"/api/storyboards/{created['id']}", headers=auth_headers).status_code == 200
    db.expire_all()
    assert db.get(Storyboard, created["id"]).last_accessed_at.year > 2020
