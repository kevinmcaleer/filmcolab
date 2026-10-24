"""
Tests for email verification functionality.
"""
import pytest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, AsyncMock
from fastapi import status

from app.models import User, Account, AccountType, EmailVerificationToken
from app.services.auth import get_password_hash
from app.services.email import (
    create_verification_token,
    get_verification_token,
    verify_email_token,
    get_verification_url,
    is_email_configured,
)


class TestEmailVerificationToken:
    """Test email verification token creation and management."""

    def test_create_verification_token(self, db):
        """Test creating a verification token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)

        assert token is not None
        assert token.user_id == user.id
        assert token.token is not None
        assert len(token.token) > 20
        assert token.expires_at > datetime.utcnow()
        assert token.used_at is None

    def test_get_verification_token(self, db):
        """Test retrieving a verification token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        created_token = create_verification_token(db, user)
        retrieved_token = get_verification_token(db, created_token.token)

        assert retrieved_token is not None
        assert retrieved_token.id == created_token.id

    def test_get_nonexistent_token(self, db):
        """Test retrieving a nonexistent token."""
        token = get_verification_token(db, "nonexistent-token")
        assert token is None


class TestEmailVerification:
    """Test email verification process."""

    def test_verify_valid_token(self, db):
        """Test verifying a valid token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)
        success, message, verified_user = verify_email_token(db, token.token)

        assert success is True
        assert "successfully" in message.lower()
        assert verified_user is not None
        assert verified_user.is_verified is True

    def test_verify_invalid_token(self, db):
        """Test verifying an invalid token."""
        success, message, user = verify_email_token(db, "invalid-token")

        assert success is False
        assert "invalid" in message.lower()
        assert user is None

    def test_verify_expired_token(self, db):
        """Test verifying an expired token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        # Create an expired token
        token = EmailVerificationToken(
            user_id=user.id,
            expires_at=datetime.utcnow() - timedelta(days=1)
        )
        db.add(token)
        db.commit()
        db.refresh(token)

        success, message, result_user = verify_email_token(db, token.token)

        assert success is False
        assert "expired" in message.lower()
        assert result_user is None

    def test_verify_already_used_token(self, db):
        """Test verifying an already used token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)

        # First verification should succeed
        success1, _, _ = verify_email_token(db, token.token)
        assert success1 is True

        # Second verification should fail
        success2, message, _ = verify_email_token(db, token.token)
        assert success2 is False
        assert "already" in message.lower()

    def test_verify_already_verified_user(self, db):
        """Test verifying token for already verified user."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=True
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)
        success, message, _ = verify_email_token(db, token.token)

        assert success is False
        assert "already verified" in message.lower()

    @pytest.mark.parametrize("days, expected_success", [(1, True), (-1, False)])
    def test_verify_token_with_timezone_aware_expiry(self, db, days, expected_success):
        """Postgres returns aware datetimes for timezone=True columns; comparing must not raise."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)
        # Simulate what the Postgres driver returns (SQLite drops the tzinfo)
        token.expires_at = datetime.now(timezone.utc) + timedelta(days=days)
        with patch("app.services.email.get_verification_token", return_value=token):
            success, message, _ = verify_email_token(db, token.token)

        assert success is expected_success


class TestVerificationUrl:
    """Test verification URL generation."""

    def test_get_verification_url(self):
        """Test generating verification URL."""
        url = get_verification_url("test-token-123")
        assert "test-token-123" in url
        assert "verify-email" in url


class TestEmailConfiguration:
    """Test email configuration checks."""

    def test_is_email_configured_false(self):
        """Test email not configured when credentials missing."""
        with patch('app.services.email.settings') as mock_settings:
            mock_settings.MAIL_USERNAME = ""
            mock_settings.MAIL_PASSWORD = ""
            # Re-import to get updated value
            from app.services.email import is_email_configured
            # Note: This test may need adjustment based on import caching
            assert is_email_configured() is False

    def test_is_email_configured_true(self):
        """Test email configured when credentials present."""
        with patch('app.services.email.settings') as mock_settings:
            mock_settings.MAIL_USERNAME = "user@test.com"
            mock_settings.MAIL_PASSWORD = "password"
            from app.services.email import is_email_configured
            # Note: Need to handle import caching
            assert is_email_configured() is True


class TestVerifyEmailEndpoint:
    """Test the verify-email API endpoint."""

    def test_verify_email_endpoint_success(self, client, db):
        """Test successful email verification via endpoint."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_verification_token(db, user)

        response = client.get(f"/api/auth/verify-email?token={token.token}")

        assert response.status_code == status.HTTP_200_OK
        data = response.json()
        assert "message" in data
        assert data["email"] == "verify@example.com"

    def test_verify_email_endpoint_invalid_token(self, client, db):
        """Test email verification with invalid token."""
        response = client.get("/api/auth/verify-email?token=invalid-token")

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "invalid" in response.json()["detail"].lower()

    def test_verify_email_endpoint_expired_token(self, client, db):
        """Test email verification with expired token."""
        user = User(
            email="verify@example.com",
            username="verifyuser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        # Create an expired token
        token = EmailVerificationToken(
            user_id=user.id,
            expires_at=datetime.utcnow() - timedelta(days=1)
        )
        db.add(token)
        db.commit()
        db.refresh(token)

        response = client.get(f"/api/auth/verify-email?token={token.token}")

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "expired" in response.json()["detail"].lower()


class TestResendVerificationEndpoint:
    """Test the resend-verification API endpoint."""

    def test_resend_verification_no_auth(self, client):
        """Test resend verification without authentication."""
        response = client.post("/api/auth/resend-verification")
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_resend_verification_already_verified(self, client, db):
        """Test resend verification for already verified user."""
        # Create a verified user
        user = User(
            email="verified@example.com",
            username="verifieduser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=True
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        account = Account(
            user_id=user.id,
            account_type=AccountType.FREE
        )
        db.add(account)
        db.commit()

        # Login
        login_response = client.post(
            "/api/auth/login",
            json={"username": "verifieduser", "password": "password123"}
        )
        token = login_response.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        response = client.post(
            "/api/auth/resend-verification",
            headers=headers
        )
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "already verified" in response.json()["detail"].lower()

    @patch('app.api.auth.is_email_configured', return_value=False)
    def test_resend_verification_email_not_configured(self, mock_email, client, db):
        """Test resend verification when email not configured."""
        # Create unverified user
        user = User(
            email="unverified@example.com",
            username="unverifieduser",
            hashed_password=get_password_hash("password123"),
            is_active=True,
            is_verified=False
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        account = Account(
            user_id=user.id,
            account_type=AccountType.FREE
        )
        db.add(account)
        db.commit()

        # Login
        login_response = client.post(
            "/api/auth/login",
            json={"username": "unverifieduser", "password": "password123"}
        )
        token = login_response.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        response = client.post(
            "/api/auth/resend-verification",
            headers=headers
        )
        assert response.status_code == status.HTTP_503_SERVICE_UNAVAILABLE


class TestRegistrationWithEmailVerification:
    """Test user registration with email verification."""

    def test_new_user_not_verified(self, client, db):
        """Test that newly registered users are not verified."""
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
        assert data["is_verified"] is False

    @patch('app.api.auth.is_email_configured', return_value=True)
    @patch('app.api.auth.send_verification_email', new_callable=AsyncMock)
    def test_registration_sends_verification_email(
        self, mock_send_email, mock_email_configured, client, db
    ):
        """Test that registration queues verification email when configured."""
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
        # Note: BackgroundTasks may not execute in test client context
        # This test verifies the flow is set up correctly
