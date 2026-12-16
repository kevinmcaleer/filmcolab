"""
AI on your own account (issues #158, #160, #624, #625): your provider keys,
your choices, and what you have spent. Keys go in and never come back out:
no response here carries one. These endpoints take a signed-in session only,
so an API token cannot add, replace or remove a key.
"""
import base64
import hashlib
import logging
import secrets
import time
from typing import Dict, Literal, Optional, Tuple
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_session_user
from app.models import User, get_db
from app.services import ai_gateway, ai_keys
from app.services.ai_gateway import catalog, providers
from app.services.auth import verify_password
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/me/ai", tags=["ai"])

Provider = Literal["openrouter", "anthropic", "openai", "gemini"]
PastedProvider = Literal["anthropic", "openai", "gemini"]

OFF = "AI isn't set up on this server yet. Ask whoever runs it to add a master key."
WRONG_PASSWORD = "That password isn't right. Try again."
NOT_A_KEY = "That doesn't look like a key. Copy the whole key from your provider and paste it again."
OPENROUTER_AUTH = "https://openrouter.ai/auth"
OPENROUTER_EXCHANGE = "https://openrouter.ai/api/v1/auth/keys"
OPENROUTER_MINUTES = 10
OPENROUTER_FAILED = "OpenRouter didn't hand over a key. Start again from your profile."
SUGGESTED_LIMIT_DOLLARS = 5

# user id -> (code verifier, when it stops being accepted); one worker, so memory is enough
_openrouter_waiting: Dict[int, Tuple[str, float]] = {}


class KeyIn(BaseModel):
    # No length rules here: a validation error echoes what was sent, and a key must never come back
    key: str
    password: str


class PasswordIn(BaseModel):
    password: str


class CodeIn(BaseModel):
    code: str = Field(..., min_length=1, max_length=500)


class SettingsIn(BaseModel):
    provider: Optional[Provider] = None
    deep_model: Optional[str] = Field(None, max_length=80)
    quick_model: Optional[str] = Field(None, max_length=80)
    monthly_cap_cents: Optional[int] = Field(None, ge=0, le=100_000)
    tone: Optional[Literal["gentle", "direct"]] = None


def _require_on() -> None:
    if not ai_keys.available():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=OFF)


def _require_password(user: User, password: str) -> None:
    """Adding or replacing a key asks for the password again, as changing the password does."""
    if not verify_password(password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=WRONG_PASSWORD)


def account_ai(db: Session, user: User) -> dict:
    keys = {row.provider: ai_keys.key_dict(row) for row in ai_keys.keys_of(db, user.id)}
    return {
        "available": ai_keys.available(),
        "providers": [{"provider": name, "label": ai_keys.PROVIDER_LABELS[name], "key": keys.get(name)}
                      for name in ai_keys.PROVIDERS],
        "settings": ai_gateway.settings_dict(db, user),
        "usage": ai_gateway.usage_summary(db, user.id),
    }


@router.get("")
async def read_ai(current_user: User = Depends(get_session_user), db: Session = Depends(get_db)):
    """Your connections (last four characters and dates only), choices and this month's spend."""
    return account_ai(db, current_user)


@router.put("/keys/{provider}")
async def put_key(provider: PastedProvider, body: KeyIn, current_user: User = Depends(get_session_user),
                  db: Session = Depends(get_db)):
    """Check a pasted key with its provider, then keep it encrypted. Replaces an earlier key."""
    _require_on()
    _require_password(current_user, body.password)
    if not ai_keys.MIN_KEY_LENGTH <= len(body.key.strip()) <= ai_keys.MAX_KEY_LENGTH:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=NOT_A_KEY)
    try:
        await providers.check_key(provider, body.key.strip())
    except providers.ProviderError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    ai_keys.store_key(db, current_user, provider, body.key)
    return account_ai(db, current_user)


@router.delete("/keys/{provider}")
async def delete_key(provider: Provider, current_user: User = Depends(get_session_user),
                     db: Session = Depends(get_db)):
    """Remove a key at once. For OpenRouter, the key should also be revoked on OpenRouter."""
    if not ai_keys.delete_key(db, current_user, provider):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No key to remove")
    return account_ai(db, current_user)


@router.put("/settings")
async def put_settings(body: SettingsIn, current_user: User = Depends(get_session_user),
                       db: Session = Depends(get_db)):
    """Save your provider, models, monthly limit and the coach's tone. They follow your account."""
    changes = body.model_dump(exclude_none=True)
    provider = changes.get("provider") or ai_gateway.settings_dict(db, current_user)["provider"]
    for name in ("deep_model", "quick_model"):
        if name in changes and not (provider and catalog.offered(provider, changes[name])):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail="That model isn't offered for this provider.")
    if provider and "provider" not in changes:
        changes["provider"] = provider
    ai_gateway.change_settings(db, current_user, changes)
    return account_ai(db, current_user)


# ---- OpenRouter: approve FilmColab on its site, no key to copy (issue #624) ----

def _challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def callback_url() -> str:
    return settings.APP_BASE_URL.rstrip("/") + "/profile/openrouter"


@router.post("/openrouter/start")
async def start_openrouter(body: PasswordIn, current_user: User = Depends(get_session_user)):
    """Where to send the browser to approve FilmColab on OpenRouter. The verifier stays on the server."""
    _require_on()
    _require_password(current_user, body.password)
    verifier = secrets.token_urlsafe(48)
    _openrouter_waiting[current_user.id] = (verifier, time.monotonic() + OPENROUTER_MINUTES * 60)
    query = urlencode({"callback_url": callback_url(), "code_challenge": _challenge(verifier),
                       "code_challenge_method": "S256", "limit": SUGGESTED_LIMIT_DOLLARS})
    return {"url": f"{OPENROUTER_AUTH}?{query}"}


async def exchange_code(code: str, verifier: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> str:
    """Trade OpenRouter's one-time code for the key the person approved. Raises ProviderError."""
    body = {"code": code, "code_verifier": verifier, "code_challenge_method": "S256"}
    try:
        async with httpx.AsyncClient(timeout=providers.TIMEOUT, transport=transport) as client:
            response = await client.post(OPENROUTER_EXCHANGE, json=body)
        key = response.json().get("key") if response.status_code < 400 else None
    except (httpx.HTTPError, ValueError) as error:
        raise providers.ProviderError("openrouter", "unreachable") from error
    if not isinstance(key, str) or len(key) < ai_keys.MIN_KEY_LENGTH:
        raise providers.ProviderError("openrouter", "failed")
    return key


@router.post("/openrouter/finish")
async def finish_openrouter(body: CodeIn, current_user: User = Depends(get_session_user),
                            db: Session = Depends(get_db)):
    """Called by the page OpenRouter sends the person back to. The code works once, for ten minutes."""
    _require_on()
    verifier, expires = _openrouter_waiting.pop(current_user.id, (None, 0.0))
    if verifier is None or time.monotonic() > expires:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=OPENROUTER_FAILED)
    try:
        key = await exchange_code(body.code, verifier)
    except providers.ProviderError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=OPENROUTER_FAILED) from error
    ai_keys.store_key(db, current_user, "openrouter", key)
    ai_gateway.change_settings(db, current_user, {"provider": "openrouter"})
    return account_ai(db, current_user)
