"""
Short-lived tokens for a cut's media URLs (issue #236).

A ``<video>`` or ``<img>`` tag can't send an Authorization header, so media
URLs carry a signed token in the query string. The token opens only the
media of one cut, and full API endpoints refuse it like any scoped token.
"""
from datetime import timedelta
from typing import Optional

from app.services.auth import create_access_token, decode_access_token
from config.settings import settings

MEDIA_TOKEN_SCOPE = "cut:media"


def create_media_token(cut_id: int, hours: Optional[int] = None) -> str:
    """A token that opens this cut's proxy, poster and filmstrip."""
    return create_access_token(
        {"sub": f"cut:{cut_id}", "scope": MEDIA_TOKEN_SCOPE, "cut_id": cut_id},
        expires_delta=timedelta(hours=hours or settings.MEDIA_URL_HOURS),
    )


def media_token_opens(token: str, cut_id: int) -> bool:
    """True when ``token`` is a valid media token for this cut."""
    payload = decode_access_token(token or "")
    return bool(payload) and payload.get("scope") == MEDIA_TOKEN_SCOPE and payload.get("cut_id") == cut_id
