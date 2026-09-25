"""
Tests for startup configuration validation.
"""
import pytest

from config.settings import Settings


def test_validate_rejects_empty_jwt_secret(monkeypatch):
    s = Settings()
    monkeypatch.setattr(s, "JWT_SECRET_KEY", "")
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        s.validate()


def test_validate_accepts_jwt_secret(monkeypatch):
    s = Settings()
    monkeypatch.setattr(s, "JWT_SECRET_KEY", "a-long-random-secret-value")
    s.validate()
