"""
Test configuration and fixtures.
"""
import os
import sys
import pytest
from typing import Generator
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

# Set test environment variables before importing app
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["SECRET_KEY"] = "test-secret-key-for-testing-only"
os.environ["JWT_SECRET_KEY"] = "test-jwt-secret-key-for-testing-only-must-be-at-least-32-chars"
os.environ["DEBUG"] = "False"

from fastapi.testclient import TestClient
from app.main import app
from app.models import Base, get_db, User, Account, AccountType
from app.services.auth import get_password_hash


# Use in-memory SQLite for tests
SQLALCHEMY_TEST_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    """Override database dependency for tests."""
    try:
        db = TestingSessionLocal()
        yield db
    finally:
        db.close()


app.dependency_overrides[get_db] = override_get_db


@pytest.fixture(scope="function")
def db() -> Generator:
    """Create a fresh database for each test."""
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture(scope="function")
def client(db) -> TestClient:
    """Create a test client."""
    return TestClient(app)


@pytest.fixture
def test_user(db) -> User:
    """Create a test user."""
    user = User(
        email="test@example.com",
        username="testuser",
        full_name="Test User",
        hashed_password=get_password_hash("testpassword123"),
        is_active=True,
        is_verified=True
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    
    # Create account
    account = Account(
        user_id=user.id,
        account_type=AccountType.FREE
    )
    db.add(account)
    db.commit()
    
    return user


@pytest.fixture
def premium_user(db) -> User:
    """Create a premium user."""
    user = User(
        email="premium@example.com",
        username="premiumuser",
        full_name="Premium User",
        hashed_password=get_password_hash("premium123"),
        is_active=True,
        is_verified=True
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    
    # Create premium account
    account = Account(
        user_id=user.id,
        account_type=AccountType.PREMIUM
    )
    db.add(account)
    db.commit()
    
    return user


@pytest.fixture
def pro_user(db) -> User:
    """Create a pro user."""
    user = User(
        email="pro@example.com",
        username="prouser",
        full_name="Pro User",
        hashed_password=get_password_hash("pro123"),
        is_active=True,
        is_verified=True
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    
    # Create pro account
    account = Account(
        user_id=user.id,
        account_type=AccountType.PRO
    )
    db.add(account)
    db.commit()
    
    return user


@pytest.fixture
def auth_headers(client, test_user) -> dict:
    """Get authentication headers for test user."""
    response = client.post(
        "/api/auth/login",
        json={"username": "testuser", "password": "testpassword123"}
    )
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def premium_auth_headers(client, premium_user) -> dict:
    """Get authentication headers for premium user."""
    response = client.post(
        "/api/auth/login",
        json={"username": "premiumuser", "password": "premium123"}
    )
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def pro_auth_headers(client, pro_user) -> dict:
    """Get authentication headers for pro user."""
    response = client.post(
        "/api/auth/login",
        json={"username": "prouser", "password": "pro123"}
    )
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def login_token(client, username: str, password: str) -> str:
    """Log in through the API and return the bearer token."""
    response = client.post("/api/auth/login", json={"username": username, "password": password})
    return response.json()["access_token"]


@pytest.fixture
def socket_db(monkeypatch):
    """WebSocket handlers open their own sessions; point them at the test database."""
    from app.api import websocket as websocket_module
    monkeypatch.setattr(websocket_module, "SessionLocal", TestingSessionLocal)
