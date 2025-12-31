"""
Tests for comments API.
"""
import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch, MagicMock
from datetime import datetime

from app.main import app
from app.models import User, Storyboard, Comment
from app.api.comment_schemas import CommentCreate, CommentResponse, CommentListResponse


client = TestClient(app)


class TestCommentsEndpoints:
    """Tests for comment endpoints."""

    def test_create_comment_endpoint_exists(self):
        """Comment creation endpoint exists and requires authentication."""
        response = client.post(
            "/api/storyboards/1/comments",
            json={"content": "Test comment"}
        )
        # Should return 403 (Forbidden) for missing auth, not 404
        assert response.status_code in [401, 403]

    def test_list_comments_endpoint_exists(self):
        """Comment list endpoint exists."""
        response = client.get("/api/storyboards/1/comments")
        # Should return 401/403 for auth, not 404
        assert response.status_code in [401, 403]

    def test_get_comment_endpoint_exists(self):
        """Get single comment endpoint exists."""
        response = client.get("/api/storyboards/1/comments/1")
        assert response.status_code in [401, 403]

    def test_update_comment_endpoint_exists(self):
        """Update comment endpoint exists."""
        response = client.put(
            "/api/storyboards/1/comments/1",
            json={"content": "Updated"}
        )
        assert response.status_code in [401, 403]

    def test_delete_comment_endpoint_exists(self):
        """Delete comment endpoint exists."""
        response = client.delete("/api/storyboards/1/comments/1")
        assert response.status_code in [401, 403]


class TestCommentSchemas:
    """Tests for comment schema validation."""

    def test_comment_create_schema(self):
        """CommentCreate schema validates content."""
        comment = CommentCreate(content="Test comment")
        assert comment.content == "Test comment"

    def test_comment_create_requires_content(self):
        """CommentCreate requires non-empty content."""
        with pytest.raises(Exception):
            CommentCreate(content="")

    def test_comment_response_schema(self):
        """CommentResponse schema includes all required fields."""
        response = CommentResponse(
            id=1,
            storyboard_id=1,
            user_id=1,
            username="testuser",
            content="Test comment",
            created_at=datetime.now(),
            updated_at=datetime.now()
        )
        assert response.id == 1
        assert response.username == "testuser"
        assert response.content == "Test comment"

    def test_comment_list_response_schema(self):
        """CommentListResponse schema includes comments list and total."""
        response = CommentListResponse(
            comments=[
                CommentResponse(
                    id=1,
                    storyboard_id=1,
                    user_id=1,
                    username="testuser",
                    content="Test",
                    created_at=datetime.now(),
                    updated_at=datetime.now()
                )
            ],
            total=1
        )
        assert len(response.comments) == 1
        assert response.total == 1


class TestCommentModel:
    """Tests for Comment model."""

    def test_comment_model_exists(self):
        """Comment model exists and has required attributes."""
        assert hasattr(Comment, 'id')
        assert hasattr(Comment, 'storyboard_id')
        assert hasattr(Comment, 'user_id')
        assert hasattr(Comment, 'content')
        assert hasattr(Comment, 'created_at')
        assert hasattr(Comment, 'updated_at')

    def test_comment_relationships(self):
        """Comment model has relationship to user and storyboard."""
        assert hasattr(Comment, 'user')
        assert hasattr(Comment, 'storyboard')
