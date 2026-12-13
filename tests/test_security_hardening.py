"""
Security hardening from the codebase review (#62): rate limits, pinned
third-party files, response headers, no internals in errors, and settings
that refuse to run without a database.
"""
import re
from pathlib import Path

import pytest
from fastapi import status

from app.models import Card, Storyboard, User
from app.services import placeholder_generator
from config.settings import Settings

TEMPLATES = Path(__file__).resolve().parent.parent / "app" / "templates"


class TestRateLimits:

    def test_login_is_limited_per_address(self, client):
        for _ in range(10):
            response = client.post("/api/auth/login", json={"username": f"nobody{_}", "password": "x"})
            assert response.status_code == status.HTTP_401_UNAUTHORIZED
        response = client.post("/api/auth/login", json={"username": "nobody", "password": "x"})
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS

    def test_wrong_passwords_lock_the_username_for_a_minute(self, client, test_user, monkeypatch):
        from app.services import rate_limit
        for _ in range(5):
            client.post("/api/auth/login", json={"username": "testuser", "password": "wrong"})
        # A new address, as an attacker spreading guesses would use
        rate_limit._hits.pop("login:testclient", None)
        response = client.post("/api/auth/login", json={"username": "testuser", "password": "testpassword123"})
        assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS

    def test_a_right_password_does_not_count_against_the_username(self, client, test_user):
        for _ in range(6):
            response = client.post("/api/auth/login", json={"username": "testuser", "password": "testpassword123"})
            assert response.status_code == status.HTTP_200_OK

    def test_register_is_limited(self, client):
        codes = [client.post("/api/auth/register", json={
            "username": f"new{i}", "email": f"new{i}@example.com", "password": "password123"}).status_code
            for i in range(11)]
        assert codes[-1] == status.HTTP_429_TOO_MANY_REQUESTS

    def test_pairing_codes_are_limited(self, client):
        codes = [client.post("/api/teleprompter/pair", json={"code": "000000"}).status_code for _ in range(11)]
        assert codes[-1] == status.HTTP_429_TOO_MANY_REQUESTS


def test_responses_carry_security_headers(client):
    response = client.get("/api/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"


def test_every_third_party_file_is_pinned_with_an_integrity_hash():
    tags = []
    for template in TEMPLATES.rglob("*.html"):
        for tag in re.findall(r"<(?:script|link)\b[^>]*\b(?:src|href)=\"https?://[^\"]+\"[^>]*>", template.read_text()):
            tags.append((template.name, tag))
    assert tags, "expected CDN tags in the templates"
    for name, tag in tags:
        url = re.search(r"(?:src|href)=\"(https?://[^\"]+)\"", tag).group(1)
        if "fonts.googleapis" in url:
            continue
        assert re.search(r"@\d+\.\d+\.\d+/", url), f"{name}: {url} is not pinned to an exact version"
        assert 'integrity="sha384-' in tag and 'crossorigin="anonymous"' in tag, f"{name}: {url} has no integrity hash"


def test_fcpxml_failure_hides_the_exception(client, auth_headers, db, test_user, monkeypatch):
    sb = Storyboard(user_id=test_user.id, title="Broken")
    db.add(sb)
    db.commit()
    db.add(Card(storyboard_id=sb.id, title="Shot", markdown_content="", position=1))
    db.commit()

    def explode(*args, **kwargs):
        raise ValueError("secret internal path /srv/app")

    monkeypatch.setattr("app.api.export.FCPXMLGenerator.generate", explode)
    response = client.get(f"/api/export/storyboards/{sb.id}/fcpxml", headers=auth_headers)
    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    assert "secret" not in response.json()["detail"]


def test_placeholders_are_drawn_once_per_shot_type():
    placeholder_generator.placeholder_for_shot_type.cache_clear()
    first = placeholder_generator.generate_placeholder("WIDE SHOT")
    assert placeholder_generator.generate_placeholder("wide") is first
    assert placeholder_generator.placeholder_for_shot_type.cache_info().hits >= 1


def test_settings_refuse_an_empty_database_url():
    settings = Settings()
    settings.DATABASE_URL = ""
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        settings.validate()


def test_changing_email_needs_verifying_again(client, auth_headers, db, test_user):
    test_user.is_verified = True
    db.commit()
    response = client.put("/api/auth/me", headers=auth_headers, json={"email": "moved@example.com"})
    assert response.status_code == status.HTTP_200_OK
    db.expire_all()
    user = db.get(User, test_user.id)
    assert user.email == "moved@example.com" and user.is_verified is False


def test_saving_the_same_email_keeps_verification(client, auth_headers, db, test_user):
    test_user.is_verified = True
    db.commit()
    client.put("/api/auth/me", headers=auth_headers, json={"email": test_user.email, "full_name": "Kev"})
    db.expire_all()
    assert db.get(User, test_user.id).is_verified is True
