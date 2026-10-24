"""
The MCP server over streamable HTTP, served by the app itself at /mcp.

Each request must carry `Authorization: Bearer <token>` (a personal API token
or a login token). The tools call the API in-process with that same header, so
the caller gets exactly their own permissions.
"""
import contextlib
import json
import logging
from typing import AsyncIterator, Optional

import httpx
from mcp.server.mcpserver import Context
from mcp.server.transport_security import TransportSecuritySettings
from starlette.datastructures import Headers

from app.mcp_server.api import FilmColabAPI
from app.mcp_server.server import build_server

logger = logging.getLogger(__name__)

INTERNAL_BASE_URL = "http://filmcolab.internal"


def bearer_token(authorization: Optional[str]) -> str:
    if authorization and authorization[:7].lower() == "bearer ":
        return authorization[7:].strip()
    return ""


class MCPEndpoint:
    """ASGI app for /mcp. A new session manager runs for each app lifespan."""

    def __init__(self):
        self.app = None  # the FastAPI app the tools call, set by attach()
        self.server = build_server(self.api_for)
        self.running = False

    def attach(self, app) -> None:
        self.app = app

    def api_for(self, ctx: Context) -> FilmColabAPI:
        token = bearer_token((ctx.headers or {}).get("authorization"))
        return FilmColabAPI(INTERNAL_BASE_URL, token, transport=httpx.ASGITransport(app=self.app))

    @contextlib.asynccontextmanager
    async def lifespan(self) -> AsyncIterator[None]:
        # Stateless JSON responses: no session to keep between requests, so it
        # works with several clients and survives restarts. Bearer auth
        # replaces the DNS-rebinding check, which is meant for unauthenticated
        # local servers.
        self.server.streamable_http_app(
            stateless_http=True,
            json_response=True,
            transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        )
        async with self.server.session_manager.run():
            self.running = True
            try:
                yield
            finally:
                self.running = False

    async def __call__(self, scope, receive, send) -> None:
        if not bearer_token(Headers(scope=scope).get("authorization")):
            await _json(send, 401, {"detail": "Send a FilmColab API token as a Bearer token"},
                        {"www-authenticate": "Bearer"})
            return
        if not self.running:
            await _json(send, 503, {"detail": "MCP server is not running"})
            return
        await self.server.session_manager.handle_request(scope, receive, send)


async def _json(send, status: int, body: dict, headers: Optional[dict] = None) -> None:
    payload = json.dumps(body).encode()
    raw = [(b"content-type", b"application/json"), (b"content-length", str(len(payload)).encode())]
    raw += [(k.encode(), v.encode()) for k, v in (headers or {}).items()]
    await send({"type": "http.response.start", "status": status, "headers": raw})
    await send({"type": "http.response.body", "body": payload})


mcp_endpoint = MCPEndpoint()
