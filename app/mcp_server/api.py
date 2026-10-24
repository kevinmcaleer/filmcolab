"""
A small async client for the FilmColab REST API, used by the MCP tools.
"""
import logging
from typing import Any, Dict, Optional

import httpx
from mcp.server.mcpserver.exceptions import ToolError

logger = logging.getLogger(__name__)


class FilmColabAPI:
    """Calls /api/... with one bearer token. Errors become ToolErrors the agent can read."""

    def __init__(self, base_url: str, token: str, transport: Optional[httpx.AsyncBaseTransport] = None,
                 timeout: float = 60.0):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.transport = transport
        self.timeout = timeout

    async def request(self, method: str, path: str, *, json: Any = None,
                      params: Optional[Dict[str, Any]] = None) -> httpx.Response:
        if not self.token:
            raise ToolError("No FilmColab API token. Create one on your profile page and set FILMCOLAB_API_TOKEN.")
        async with httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=self.timeout,
                                     headers={"Authorization": f"Bearer {self.token}"}) as client:
            try:
                response = await client.request(method, f"/api{path}", json=json, params=params)
            except httpx.HTTPError as e:
                logger.warning("FilmColab API unreachable: %s", e)
                raise ToolError(f"Could not reach FilmColab at {self.base_url}: {e}")
        if response.status_code >= 400:
            raise ToolError(f"FilmColab API {response.status_code}: {error_detail(response)}")
        return response

    async def get(self, path: str, **params) -> Any:
        return (await self.request("GET", path, params=params or None)).json()

    async def post(self, path: str, json: Any = None) -> Any:
        return (await self.request("POST", path, json=json)).json()

    async def put(self, path: str, json: Any = None) -> Any:
        return (await self.request("PUT", path, json=json)).json()

    async def delete(self, path: str) -> None:
        await self.request("DELETE", path)


def error_detail(response: httpx.Response) -> str:
    """The API's `detail` message, or the start of the body."""
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        detail = None
    if isinstance(detail, list):
        # FastAPI validation errors
        return "; ".join(f"{'.'.join(str(p) for p in d.get('loc', [])[1:])}: {d.get('msg')}" for d in detail)
    return str(detail or response.text[:200] or response.reason_phrase)
