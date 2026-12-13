"""
Tests for authentication API endpoints.
"""
import pytest
from fastapi import status


class TestUserRegistration:
    """Test user registration endpoint."""
    
    def test_register_new_user(self, client, db):
        """Test successful user registration."""
        response = client.post(
            "/api/auth/register",
            json={
                "email": "newuser@example.com",
                "username": "newuser",
                "full_name": "New User",
                "password": "password123"
            }
        )
        
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert data["email"] == "newuser@example.com"
        assert data["username"] == "newuser"
        assert data["full_name"] == "New User"
        assert data["is_active"] is True
        assert "id" in data
        assert "hashed_password" not in data

    def test_register_returns_a_signed_in_session(self, client, db):
        """Issue #320: creating an account signs you in, with no second log in."""
        data = client.post("/api/auth/register", json={
            "email": "kev@example.com", "username": "kev", "password": "robotarm-2026",
        }).json()
        assert data["token_type"] == "bearer"
        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {data['access_token']}"})
        assert me.status_code == status.HTTP_200_OK
        assert me.json()["username"] == "kev"
    
    def test_register_duplicate_email(self, client, test_user):
        """Test registration with duplicate email."""
        response = client.post(
            "/api/auth/register",
            json={
                "email": "test@example.com",
                "username": "different",
                "password": "password123"
            }
        )
        
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "Email already registered" in response.json()["detail"]
    
    def test_register_duplicate_username(self, client, test_user):
        """Test registration with duplicate username."""
        response = client.post(
            "/api/auth/register",
            json={
                "email": "different@example.com",
                "username": "testuser",
                "password": "password123"
            }
        )
        
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "Username already taken" in response.json()["detail"]
    
    def test_register_short_password(self, client):
        """Test registration with short password."""
        response = client.post(
            "/api/auth/register",
            json={
                "email": "test@example.com",
                "username": "testuser",
                "password": "short"
            }
        )
        
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_ENTITY
    
    def test_register_invalid_email(self, client):
        """Test registration with invalid email."""
        response = client.post(
            "/api/auth/register",
            json={
                "email": "notanemail",
                "username": "testuser",
                "password": "password123"
            }
        )
        
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_ENTITY


class TestUserLogin:
    """Test user login endpoint."""
    
    def test_login_success(self, client, test_user):
        """Test successful login."""
        response = client.post(
            "/api/auth/login",
            json={
                "username": "testuser",
                "password": "testpassword123"
            }
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert "access_token" in data
        assert data["token_type"] == "bearer"
        assert len(data["access_token"]) > 0
    
    def test_login_wrong_password(self, client, test_user):
        """Test login with wrong password."""
        response = client.post(
            "/api/auth/login",
            json={
                "username": "testuser",
                "password": "wrongpassword"
            }
        )
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
        assert "Incorrect username or password" in response.json()["detail"]
    
    def test_login_nonexistent_user(self, client):
        """Test login with nonexistent user."""
        response = client.post(
            "/api/auth/login",
            json={
                "username": "nonexistent",
                "password": "password123"
            }
        )
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
    
    def test_login_inactive_user(self, client, db, test_user):
        """Test login with inactive user."""
        # Deactivate user
        test_user.is_active = False
        db.commit()
        
        response = client.post(
            "/api/auth/login",
            json={
                "username": "testuser",
                "password": "testpassword123"
            }
        )
        
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert "Inactive user" in response.json()["detail"]


class TestCurrentUser:
    """Test current user endpoints."""
    
    def test_get_current_user(self, client, auth_headers):
        """Test getting current user info."""
        response = client.get("/api/auth/me", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["email"] == "test@example.com"
        assert data["username"] == "testuser"
        assert "hashed_password" not in data
    
    def test_get_current_user_no_token(self, client):
        """Test getting current user without token."""
        response = client.get("/api/auth/me")
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
    
    def test_get_current_user_invalid_token(self, client):
        """Test getting current user with invalid token."""
        response = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer invalid.token.here"}
        )
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
    
    def test_update_current_user(self, client, auth_headers):
        """Test updating current user."""
        response = client.put(
            "/api/auth/me",
            headers=auth_headers,
            json={
                "full_name": "Updated Name",
                "email": "updated@example.com"
            }
        )
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert data["full_name"] == "Updated Name"
        assert data["email"] == "updated@example.com"
    
    def test_theme_is_unset_until_chosen(self, client, auth_headers):
        """A new account has no theme: the page follows the device."""
        response = client.get("/api/auth/me", headers=auth_headers)

        assert response.json()["theme"] is None

    @pytest.mark.parametrize("theme", ["light", "dark", "system"])
    def test_update_theme(self, client, auth_headers, theme):
        """The theme picked in the account menu is saved on the profile."""
        response = client.put("/api/auth/me", headers=auth_headers, json={"theme": theme})

        assert response.status_code == status.HTTP_200_OK
        assert response.json()["theme"] == theme
        me = client.get("/api/auth/me", headers=auth_headers).json()
        assert me["theme"] == theme
        assert me["full_name"] == "Test User"

    def test_update_theme_rejects_unknown_values(self, client, auth_headers):
        """Only light, dark and system are themes."""
        response = client.put("/api/auth/me", headers=auth_headers, json={"theme": "sepia"})

        assert response.status_code == 422

    def test_update_user_duplicate_email(self, client, auth_headers, db):
        """Test updating user with duplicate email."""
        # Create another user
        from app.models import User
        from app.services.auth import get_password_hash
        
        other_user = User(
            email="other@example.com",
            username="otheruser",
            hashed_password=get_password_hash("password123"),
            is_active=True
        )
        db.add(other_user)
        db.commit()
        
        response = client.put(
            "/api/auth/me",
            headers=auth_headers,
            json={"email": "other@example.com"}
        )
        
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "Email already registered" in response.json()["detail"]
    
    def test_update_user_password(self, client, auth_headers):
        """Test updating user password."""
        response = client.put(
            "/api/auth/me",
            headers=auth_headers,
            json={"password": "newpassword123"}
        )
        
        assert response.status_code == status.HTTP_200_OK
        
        # Try logging in with new password
        login_response = client.post(
            "/api/auth/login",
            json={
                "username": "testuser",
                "password": "newpassword123"
            }
        )
        
        assert login_response.status_code == status.HTTP_200_OK


class TestAccountInfo:
    """Test account info endpoint."""
    
    def test_get_account_info(self, client, auth_headers):
        """Test getting account information."""
        response = client.get("/api/auth/account", headers=auth_headers)
        
        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert "id" in data
        assert "account_type" in data
        assert data["account_type"] == "free"
    
    def test_get_account_info_no_auth(self, client):
        """Test getting account info without authentication."""
        response = client.get("/api/auth/account")
        
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
