"""
A user's AI provider keys, encrypted on their account (issue #158).

Each key is encrypted with AES-256-GCM under its own random data key, and
that data key is wrapped by the master key, which lives outside the database
(a file or the environment). The user id and provider are bound into both
steps, so a row copied onto another account does not decrypt. Nothing here
returns a key except `reveal`, which only the AI gateway calls.
"""
import base64
import logging
import os
from datetime import datetime, timezone
from typing import List, Optional

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy.orm import Session

from app.models import AiProviderKey, User
from config.settings import settings

logger = logging.getLogger(__name__)

PROVIDERS = ("openrouter", "anthropic", "openai", "gemini")
PROVIDER_LABELS = {"openrouter": "OpenRouter", "anthropic": "Anthropic", "openai": "OpenAI", "gemini": "Google Gemini"}
KEY_BYTES = 32
NONCE_BYTES = 12
MIN_KEY_LENGTH = 16
MAX_KEY_LENGTH = 400


class AiKeysOff(Exception):
    """The server has no master key, so no key can be stored or used."""


class KeyUnreadable(Exception):
    """A stored key would not decrypt: wrong master key, or the row was tampered with."""


def _decoded(value: str) -> Optional[bytes]:
    try:
        key = base64.b64decode(value.strip(), validate=True)
    except ValueError:
        return None
    return key if len(key) == KEY_BYTES else None


def _master_key_text() -> str:
    path = settings.AI_KEYS_MASTER_KEY_FILE
    if path and os.path.isfile(path):
        with open(path, encoding="utf-8") as handle:
            return handle.read()
    return settings.AI_KEYS_MASTER_KEY


def master_key() -> bytes:
    """The key that wraps data keys. Raises AiKeysOff when it is missing or not 32 bytes of base64."""
    key = _decoded(_master_key_text() or "")
    if key is None:
        raise AiKeysOff()
    return key


def available() -> bool:
    try:
        master_key()
    except AiKeysOff:
        return False
    return True


def _master_for(version: int) -> bytes:
    if version == settings.AI_KEYS_MASTER_KEY_VERSION:
        return master_key()
    previous = _decoded(settings.AI_KEYS_PREVIOUS_MASTER_KEY or "")
    if previous is None:
        raise KeyUnreadable()
    return previous


def _bound_to(user_id: int, provider: str) -> bytes:
    return f"filmcolab:ai-key:{user_id}:{provider}".encode("utf-8")


def _seal(row: AiProviderKey, secret: str) -> None:
    bound = _bound_to(row.user_id, row.provider)
    data_key = AESGCM.generate_key(bit_length=256)
    row.nonce = os.urandom(NONCE_BYTES)
    row.ciphertext = AESGCM(data_key).encrypt(row.nonce, secret.encode("utf-8"), bound)
    row.wrap_nonce = os.urandom(NONCE_BYTES)
    row.wrapped_key = AESGCM(master_key()).encrypt(row.wrap_nonce, data_key, bound)
    row.key_version = settings.AI_KEYS_MASTER_KEY_VERSION


def key_row(db: Session, user_id: int, provider: str) -> Optional[AiProviderKey]:
    return db.query(AiProviderKey).filter(AiProviderKey.user_id == user_id,
                                          AiProviderKey.provider == provider).first()


def keys_of(db: Session, user_id: int) -> List[AiProviderKey]:
    return db.query(AiProviderKey).filter(AiProviderKey.user_id == user_id).all()


def store_key(db: Session, user: User, provider: str, secret: str) -> AiProviderKey:
    """Encrypt and keep a key, replacing the user's earlier key for the provider. Commits."""
    secret = secret.strip()
    row = key_row(db, user.id, provider) or AiProviderKey(user_id=user.id, provider=provider)
    _seal(row, secret)
    row.last4 = secret[-4:]
    row.created_at = datetime.now(timezone.utc)
    row.last_used_at = None
    row.last_used_for = None
    db.add(row)
    db.commit()
    db.refresh(row)
    logger.info("AI key for %s stored for user %s", provider, user.id)
    return row


def delete_key(db: Session, user: User, provider: str) -> bool:
    """Remove the ciphertext at once. Commits."""
    row = key_row(db, user.id, provider)
    if row is None:
        return False
    db.delete(row)
    db.commit()
    logger.info("AI key for %s removed for user %s", provider, user.id)
    return True


def reveal(db: Session, row: AiProviderKey) -> str:
    """
    The key itself, for one provider call. Only the AI gateway may call this.
    A row wrapped by an earlier master key is re-wrapped with the current one.
    """
    bound = _bound_to(row.user_id, row.provider)
    try:
        data_key = AESGCM(_master_for(row.key_version)).decrypt(row.wrap_nonce, row.wrapped_key, bound)
        secret = AESGCM(data_key).decrypt(row.nonce, row.ciphertext, bound).decode("utf-8")
    except InvalidTag as error:
        logger.warning("AI key %s for user %s would not decrypt", row.id, row.user_id)
        raise KeyUnreadable() from error
    if row.key_version != settings.AI_KEYS_MASTER_KEY_VERSION:
        _seal(row, secret)
        db.commit()
    return secret


def note_use(db: Session, row: AiProviderKey, task: str) -> None:
    row.last_used_at = datetime.now(timezone.utc)
    row.last_used_for = task
    db.commit()


def key_dict(row: AiProviderKey) -> dict:
    """What a person may see of a key: never the key."""
    return {"provider": row.provider, "label": PROVIDER_LABELS[row.provider], "last4": row.last4,
            "created_at": row.created_at, "last_used_at": row.last_used_at, "last_used_for": row.last_used_for}
