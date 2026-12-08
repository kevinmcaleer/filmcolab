"""
YouTube without a sign-in: read a video id out of a pasted URL, and look up a
video's title, thumbnail and (with a Data API key) publish date and length.
"""
import logging
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Optional, Tuple
from urllib.parse import parse_qs, urlparse

import httpx

from config.settings import settings

logger = logging.getLogger(__name__)

VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com",
                 "www.youtube-nocookie.com"}
# Path prefixes that carry the id, and the kind of video each one implies
PATH_KINDS = {"shorts": "short", "live": "live", "embed": None, "v": None}

OEMBED_URL = "https://www.youtube.com/oembed"
DATA_API_URL = "https://www.googleapis.com/youtube/v3/videos"


class VideoRefError(ValueError):
    """The text is not a YouTube video URL or id."""


def parse_video_ref(text: str) -> Tuple[str, Optional[str]]:
    """
    The video id in a YouTube URL or bare id, and the kind of video the URL
    shows (``short`` or ``live``; None when the URL does not say).
    """
    value = (text or "").strip()
    if VIDEO_ID.match(value):
        return value, None
    url = urlparse(value if "://" in value else f"https://{value}")
    host = (url.hostname or "").lower()
    parts = [part for part in url.path.split("/") if part]
    candidate, kind = None, None
    if host == "youtu.be" and parts:
        candidate = parts[0]
    elif host in YOUTUBE_HOSTS:
        if parts[:1] == ["watch"]:
            candidate = (parse_qs(url.query).get("v") or [None])[0]
        elif len(parts) >= 2 and parts[0] in PATH_KINDS:
            candidate, kind = parts[1], PATH_KINDS[parts[0]]
    if candidate and VIDEO_ID.match(candidate):
        return candidate, kind
    raise VideoRefError(
        "That isn't a YouTube video link. Paste a link such as https://youtu.be/dQw4w9WgXcQ or the 11-character video id."
    )


def watch_url(video_id: str, kind: str = "main") -> str:
    """The link that opens the video on YouTube."""
    if kind == "short":
        return f"https://www.youtube.com/shorts/{video_id}"
    return f"https://www.youtube.com/watch?v={video_id}"


@dataclass
class VideoDetails:
    """What could be found out about a video; anything unknown is None."""
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    published_at: Optional[datetime] = None
    duration_seconds: Optional[int] = None


def iso_duration_seconds(value: Optional[str]) -> Optional[int]:
    """An ISO 8601 duration such as PT1H2M5S as seconds."""
    match = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", value or "")
    if not match or not any(match.groups()):
        return None
    days, hours, minutes, seconds = (int(group or 0) for group in match.groups())
    return ((days * 24 + hours) * 60 + minutes) * 60 + seconds


def best_thumbnail(thumbnails: dict) -> Optional[str]:
    for size in ("maxres", "standard", "high", "medium", "default"):
        if size in thumbnails:
            return thumbnails[size].get("url")
    return None


async def fetch_video_details(video_id: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> VideoDetails:
    """
    The video's details: from the Data API when YOUTUBE_API_KEY is set (title,
    thumbnail, publish date, length), otherwise from oEmbed (title, thumbnail).
    A failed lookup returns empty details, so the caller can ask for them by hand.
    """
    try:
        async with httpx.AsyncClient(timeout=8.0, transport=transport) as client:
            if settings.YOUTUBE_API_KEY:
                return await _from_data_api(client, video_id)
            return await _from_oembed(client, video_id)
    except (httpx.HTTPError, ValueError, KeyError) as error:
        logger.warning("Couldn't look up YouTube video %s: %s", video_id, error)
        return VideoDetails()


async def _from_oembed(client: httpx.AsyncClient, video_id: str) -> VideoDetails:
    response = await client.get(OEMBED_URL, params={"url": watch_url(video_id), "format": "json"})
    response.raise_for_status()
    data = response.json()
    return VideoDetails(title=data.get("title"), thumbnail_url=data.get("thumbnail_url"))


async def _from_data_api(client: httpx.AsyncClient, video_id: str) -> VideoDetails:
    response = await client.get(DATA_API_URL, params={
        "id": video_id, "part": "snippet,contentDetails", "key": settings.YOUTUBE_API_KEY,
    })
    response.raise_for_status()
    items = response.json().get("items") or []
    if not items:
        return VideoDetails()
    snippet, details = items[0].get("snippet", {}), items[0].get("contentDetails", {})
    published = snippet.get("publishedAt")
    return VideoDetails(
        title=snippet.get("title"),
        thumbnail_url=best_thumbnail(snippet.get("thumbnails", {})),
        published_at=datetime.fromisoformat(published.replace("Z", "+00:00")) if published else None,
        duration_seconds=iso_duration_seconds(details.get("duration")),
    )
