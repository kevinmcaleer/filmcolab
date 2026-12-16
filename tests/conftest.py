"""
Test configuration and fixtures.
"""
import os
import anyio.from_thread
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

import bcrypt
from fastapi.testclient import TestClient
from app.main import app
from app.models import Base, get_db, User, Account, AccountType
from app.services.auth import get_password_hash


# bcrypt's default cost takes about a quarter of a second per hash, and the
# user fixtures hash a password for nearly every test. The lowest cost keeps
# the same code path at a fraction of the time (#69).
_default_gensalt = bcrypt.gensalt


def _cheap_gensalt(rounds: int = 4, prefix: bytes = b"2b") -> bytes:
    return _default_gensalt(rounds=4, prefix=prefix)


bcrypt.gensalt = _cheap_gensalt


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


@pytest.fixture(autouse=True)
def fresh_rate_limits():
    """Each test starts with no recorded requests, so logins in earlier tests don't trip a limit."""
    from app.services import rate_limit
    rate_limit.reset()
    yield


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
def client(db) -> Generator[TestClient, None, None]:
    """
    A test client whose requests and sockets all run on one event loop, as in
    a uvicorn worker. Without it each socket gets its own loop and thread, and
    a broadcast from one socket can miss waking another, hanging the test
    (#306). The app's lifespan isn't started.
    """
    test_client = TestClient(app)
    with anyio.from_thread.start_blocking_portal(**test_client.async_backend) as portal:
        test_client.portal = portal
        yield test_client
        test_client.portal = None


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
def socket_db(monkeypatch, client):
    """
    WebSocket handlers open their own sessions; point them at the test database.

    Every socket in the test also shares one event loop, as in the server.
    Without that each socket runs on its own thread and loop, and a broadcast
    from one socket's handler can fail to wake a reader waiting on another,
    which hung CI in test_cue_reaches_the_storyboard_editor.
    """
    from app.api import websocket as websocket_module
    from app.services.websocket_manager import manager
    monkeypatch.setattr(websocket_module, "SessionLocal", TestingSessionLocal)
    # The live script's saves (#590) use the test database too
    monkeypatch.setattr(manager, "session_factory", TestingSessionLocal)
    with anyio.from_thread.start_blocking_portal() as portal:
        client.portal = portal
        yield
        client.portal = None


# --- Review cuts (epic #252) ---------------------------------------------

@pytest.fixture
def cut_storage(tmp_path, monkeypatch):
    """Cut uploads and media in a temporary folder, processed inline (not on the worker thread)."""
    from config.settings import settings
    from app.services import cut_processing, media_storage

    monkeypatch.setattr(settings, "CUT_WORK_DIR", str(tmp_path / "work"))
    storage = media_storage.LocalStorage(tmp_path / "store")
    media_storage.set_storage(storage)
    monkeypatch.setattr(
        cut_processing, "enqueue_cut",
        lambda cut_id: cut_processing.process_cut(cut_id, TestingSessionLocal),
    )
    yield storage
    media_storage.set_storage(None)


@pytest.fixture(scope="session")
def sample_video(tmp_path_factory):
    """A 2-second 25 fps MOV with audio and a 01:00:00:00 start timecode, made with ffmpeg."""
    import shutil
    import subprocess
    if shutil.which("ffmpeg") is None:
        pytest.fail("ffmpeg is needed for the review cut tests: install it (apt-get install ffmpeg)")
    path = tmp_path_factory.mktemp("video") / "sample cut.mov"
    subprocess.run([
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=25",
        "-f", "lavfi", "-i", "sine=duration=2",
        "-timecode", "01:00:00:00", "-c:v", "libx264", "-c:a", "aac", "-shortest", str(path),
    ], check=True)
    return path


def upload_cut(client, headers, storyboard_id, path, chunk_size=None):
    """Upload a video in chunks through the API; returns the final cut JSON."""
    data = path.read_bytes()
    started = client.post(
        f"/api/storyboards/{storyboard_id}/cuts",
        json={"filename": path.name, "size": len(data), "content_type": "video/quicktime"},
        headers=headers,
    )
    assert started.status_code == 201, started.text
    cut = started.json()
    step = chunk_size or len(data)
    for offset in range(0, len(data), step):
        response = client.put(
            f"/api/cuts/{cut['id']}/chunks?offset={offset}",
            content=data[offset:offset + step],
            headers=headers,
        )
        assert response.status_code == 200, response.text
        cut = response.json()
    return cut


def make_ready_cut(db, storyboard_id, title="Rough cut", fps=(25, 1), frames=250):
    """A cut that is ready to play, without running ffmpeg (keys point nowhere)."""
    from app.models import Cut, CutStatus
    cut = Cut(
        storyboard_id=storyboard_id, title=title, original_filename="cut.mov", size_bytes=100,
        received_bytes=100, status=CutStatus.READY, progress=100, fps_num=fps[0], fps_den=fps[1],
        frame_count=frames, duration_seconds=frames * fps[1] / fps[0], start_timecode="01:00:00:00",
        width=1920, height=1080, proxy_key="p/proxy.mp4", poster_key="p/poster.jpg",
        filmstrip_key="p/filmstrip.jpg", filmstrip_frames=10, filmstrip_interval=1.0,
    )
    db.add(cut)
    db.commit()
    db.refresh(cut)
    return cut


@pytest.fixture
def ai_master_key(monkeypatch) -> str:
    """Turn on AI key storage with a fresh master key, as a server with one set up (issue #158)."""
    import base64
    from config.settings import settings as app_settings
    key = base64.b64encode(os.urandom(32)).decode("ascii")
    monkeypatch.setattr(app_settings, "AI_KEYS_MASTER_KEY", key)
    monkeypatch.setattr(app_settings, "AI_KEYS_MASTER_KEY_FILE", "")
    monkeypatch.setattr(app_settings, "AI_KEYS_MASTER_KEY_VERSION", 1)
    monkeypatch.setattr(app_settings, "AI_KEYS_PREVIOUS_MASTER_KEY", "")
    return key
