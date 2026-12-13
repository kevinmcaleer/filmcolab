"""
A small in-memory rate limiter for endpoints anyone can reach (issue #237).

The app runs one uvicorn worker, so a dictionary of recent request times per
client is enough. Each limit is a named bucket: at most ``limit`` requests
from one client address in ``window`` seconds.
"""
import time
from collections import defaultdict, deque
from typing import Callable

from fastapi import HTTPException, Request, status

_hits: dict = defaultdict(deque)


def client_address(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def check_rate(key: str, limit: int, window: float, now: Callable[[], float] = time.monotonic) -> bool:
    """Record a hit for ``key``; False when it is over the limit."""
    hits = _hits[key]
    current = now()
    while hits and current - hits[0] >= window:
        hits.popleft()
    if len(hits) >= limit:
        return False
    hits.append(current)
    return True


def over_limit(key: str, limit: int, window: float, now: Callable[[], float] = time.monotonic) -> bool:
    """Whether ``key`` already has ``limit`` hits in the window, without recording one."""
    hits = _hits.get(key)
    if not hits:
        return False
    current = now()
    return sum(1 for hit in hits if current - hit < window) >= limit


def rate_limited(bucket: str, limit: int, window: float = 60):
    """A dependency that refuses a client with 429 once it is over the limit."""
    def dependency(request: Request) -> None:
        if not check_rate(f"{bucket}:{client_address(request)}", limit, window):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Wait a minute and try again.",
            )
    return dependency


def reset() -> None:
    """Forget every hit (tests)."""
    _hits.clear()
