"""
Headers every HTTP response carries (#62).

- X-Content-Type-Options: nosniff stops a browser treating an uploaded file
  or a JSON answer as a script or a page.
- Referrer-Policy: strict-origin-when-cross-origin sends only the site's
  address, never a page's path, to other sites.

A Content-Security-Policy is left out for now: the templates still have
inline onclick handlers (#68), which a useful policy would block.
"""
SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
]


class SecurityHeaders:
    """Pure ASGI middleware, so streamed responses and WebSockets pass through untouched."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                present = {name.lower() for name, _ in message.get("headers", [])}
                extra = [header for header in SECURITY_HEADERS if header[0] not in present]
                message = {**message, "headers": list(message.get("headers", [])) + extra}
            await send(message)

        await self.app(scope, receive, send_with_headers)
