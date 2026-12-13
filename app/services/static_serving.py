"""
How the app's own files reach the browser (issue #472): compressed, and kept
by the browser for as long as their URL stays the same.
"""
from starlette.middleware.gzip import GZipMiddleware
from starlette.staticfiles import StaticFiles
from starlette.types import Receive, Scope, Send

# A static URL carrying ?v= changes whenever any static file changes
# (static_asset_version), so the browser never has to ask again for it
KEEP_FOREVER = "public, max-age=31536000, immutable"

# Video and pictures are compressed already, and a cut's proxy answers range
# requests; the MCP endpoint streams. Both go out as they are.
UNCOMPRESSED_PATHS = ("/mcp",)
UNCOMPRESSED_PARTS = ("/media/", "/static/img/")


def has_version(query_string: bytes) -> bool:
    """Does the URL carry a ?v= cache-busting value?"""
    return any(part.startswith(b"v=") and len(part) > 2 for part in query_string.split(b"&"))


class VersionedStaticFiles(StaticFiles):
    """Static files that a browser keeps when they are asked for with ?v=."""

    async def get_response(self, path: str, scope: Scope):
        response = await super().get_response(path, scope)
        if response.status_code in (200, 304) and has_version(scope.get("query_string", b"")):
            response.headers["Cache-Control"] = KEEP_FOREVER
        return response


def compresses(path: str) -> bool:
    """Pages, scripts, styles and API answers are compressed; media and streams are not."""
    return not path.startswith(UNCOMPRESSED_PATHS) and not any(part in path for part in UNCOMPRESSED_PARTS)


class CompressText(GZipMiddleware):
    """Gzip for everything but media and streams."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and not compresses(scope["path"]):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)
