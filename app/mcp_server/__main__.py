"""
Run the FilmColab MCP server over stdio:

    FILMCOLAB_URL=https://www.filmcolab.net FILMCOLAB_API_TOKEN=fc_... python -m app.mcp_server

FILMCOLAB_EXPORT_DIR sets where export_fcpxml and export_keynote save files (default: the
current directory).
"""
import logging
import os
import sys
from pathlib import Path

from app.mcp_server.api import FilmColabAPI
from app.mcp_server.server import build_server

DEFAULT_URL = "https://www.filmcolab.net"


def main() -> None:
    # stdout carries the protocol, so logs go to stderr
    logging.basicConfig(level=os.environ.get("FILMCOLAB_LOG_LEVEL", "WARNING"), stream=sys.stderr)
    api = FilmColabAPI(os.environ.get("FILMCOLAB_URL", DEFAULT_URL), os.environ.get("FILMCOLAB_API_TOKEN", ""))
    export_dir = Path(os.environ.get("FILMCOLAB_EXPORT_DIR", "."))
    build_server(lambda ctx: api, export_dir=export_dir).run("stdio")


if __name__ == "__main__":
    main()
