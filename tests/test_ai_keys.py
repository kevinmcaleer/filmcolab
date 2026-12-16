"""AI keys on a user's account (issue #158): encrypted, write-only, bound to their owner."""
import base64
import os

import pytest

from app.models import AiProviderKey
from app.services import ai_keys
from config.settings import settings

SECRET = "sk-test-0123456789abcdefWXYZ"


def a_master_key() -> str:
    return base64.b64encode(os.urandom(32)).decode("ascii")


@pytest.fixture
def master_key(monkeypatch):
    key = a_master_key()
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", key)
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_FILE", "")
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_VERSION", 1)
    monkeypatch.setattr(settings, "AI_KEYS_PREVIOUS_MASTER_KEY", "")
    return key


def test_off_without_a_master_key(monkeypatch):
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", "")
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_FILE", "")
    assert ai_keys.available() is False
    with pytest.raises(ai_keys.AiKeysOff):
        ai_keys.master_key()


def test_a_master_key_of_the_wrong_length_is_refused(monkeypatch):
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_FILE", "")
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", base64.b64encode(b"short").decode("ascii"))
    assert ai_keys.available() is False
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", "not base64 at all!")
    assert ai_keys.available() is False


def test_master_key_is_read_from_a_file_first(monkeypatch, tmp_path):
    in_file = a_master_key()
    path = tmp_path / "master.key"
    path.write_text(in_file + "\n")
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_FILE", str(path))
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", a_master_key())
    assert ai_keys.master_key() == base64.b64decode(in_file)


def test_stored_key_is_ciphertext_and_reveals(db, test_user, master_key):
    row = ai_keys.store_key(db, test_user, "anthropic", f"  {SECRET} ")
    assert row.last4 == "WXYZ"
    assert SECRET.encode() not in row.ciphertext
    assert SECRET.encode() not in row.wrapped_key
    assert ai_keys.reveal(db, row) == SECRET


def test_storing_again_replaces_the_key(db, test_user, master_key):
    ai_keys.store_key(db, test_user, "openai", SECRET)
    ai_keys.store_key(db, test_user, "openai", "sk-another-key-000000001111")
    rows = ai_keys.keys_of(db, test_user.id)
    assert len(rows) == 1
    assert ai_keys.reveal(db, rows[0]) == "sk-another-key-000000001111"


def test_a_row_copied_to_another_account_does_not_decrypt(db, test_user, premium_user, master_key):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    copy = AiProviderKey(user_id=premium_user.id, provider="anthropic", ciphertext=row.ciphertext, nonce=row.nonce,
                         wrapped_key=row.wrapped_key, wrap_nonce=row.wrap_nonce, key_version=1, last4=row.last4)
    db.add(copy)
    db.commit()
    with pytest.raises(ai_keys.KeyUnreadable):
        ai_keys.reveal(db, copy)


def test_a_row_moved_to_another_provider_does_not_decrypt(db, test_user, master_key):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    row.provider = "openai"
    db.commit()
    with pytest.raises(ai_keys.KeyUnreadable):
        ai_keys.reveal(db, row)


def test_the_wrong_master_key_does_not_decrypt(db, test_user, master_key, monkeypatch):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", a_master_key())
    with pytest.raises(ai_keys.KeyUnreadable):
        ai_keys.reveal(db, row)


def test_rotating_the_master_key_rewraps_on_next_use(db, test_user, master_key, monkeypatch):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    monkeypatch.setattr(settings, "AI_KEYS_PREVIOUS_MASTER_KEY", master_key)
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY", a_master_key())
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_VERSION", 2)
    assert ai_keys.reveal(db, row) == SECRET
    assert row.key_version == 2
    monkeypatch.setattr(settings, "AI_KEYS_PREVIOUS_MASTER_KEY", "")
    assert ai_keys.reveal(db, row) == SECRET


def test_an_old_row_without_the_previous_master_key_is_unreadable(db, test_user, master_key, monkeypatch):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    monkeypatch.setattr(settings, "AI_KEYS_MASTER_KEY_VERSION", 2)
    with pytest.raises(ai_keys.KeyUnreadable):
        ai_keys.reveal(db, row)


def test_delete_removes_the_row(db, test_user, master_key):
    ai_keys.store_key(db, test_user, "gemini", SECRET)
    assert ai_keys.delete_key(db, test_user, "gemini") is True
    assert ai_keys.keys_of(db, test_user.id) == []
    assert ai_keys.delete_key(db, test_user, "gemini") is False


def test_what_a_person_sees_never_holds_the_key(db, test_user, master_key):
    row = ai_keys.store_key(db, test_user, "anthropic", SECRET)
    ai_keys.note_use(db, row, "script_review")
    shown = ai_keys.key_dict(row)
    assert SECRET not in repr(shown)
    assert shown["last4"] == "WXYZ" and shown["last_used_for"] == "script_review"
