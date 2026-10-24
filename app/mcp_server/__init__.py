"""
FilmColab MCP server (Issue #80): lets an agent read and write storyboards,
cards, scripts and thumbnails through the Model Context Protocol.

Every tool is a thin wrapper over the REST API, called with the user's
personal API token, so permissions, card limits and live updates behave
exactly as they do in the browser.

    python -m app.mcp_server          stdio, for Claude Desktop / Claude Code
    POST /mcp                         streamable HTTP, mounted on the app
"""
from app.mcp_server.server import build_server

__all__ = ["build_server"]
