MCP Server for Agents
=====================

FilmColab includes a `Model Context Protocol <https://modelcontextprotocol.io>`_
server, so an AI agent such as Claude can read and write storyboards, scripts
and card thumbnails directly (issue #80). Every tool calls the normal REST API
with your own API token, so the agent can do exactly what you can do in the
browser, and anyone with the storyboard open sees its changes live.

API tokens
----------

The agent signs in with a personal API token, never your password.

1. Open **Account → Profile** and find **API Tokens**.
2. Enter a name (for example "Claude on my laptop") and choose **Create token**.
3. Copy the token (it starts with ``fc_``). It is shown only once.

Tokens can be revoked from the same card at any time; requests using a revoked
token fail straight away. Only a SHA-256 hash of each token is stored. A token
can call every API endpoint you can, except listing, creating or revoking
tokens, which needs a signed-in session.

Connecting over HTTP
--------------------

The app serves the MCP server at ``/mcp`` (streamable HTTP, JSON responses).
Send the token as a bearer token. For Claude Code:

.. code-block:: bash

   claude mcp add --transport http filmcolab https://www.filmcolab.net/mcp \
       --header "Authorization: Bearer fc_your_token"

Or in a project's ``.mcp.json``:

.. code-block:: json

   {
     "mcpServers": {
       "filmcolab": {
         "type": "http",
         "url": "https://www.filmcolab.net/mcp",
         "headers": {"Authorization": "Bearer ${FILMCOLAB_API_TOKEN}"}
       }
     }
   }

Connecting over stdio
---------------------

Clients that start a local process (such as Claude Desktop) can run the server
from a checkout of this repository. It talks to FilmColab over HTTPS:

.. code-block:: json

   {
     "mcpServers": {
       "filmcolab": {
         "command": "uv",
         "args": ["run", "--directory", "/path/to/filmcolab", "python", "-m", "app.mcp_server"],
         "env": {
           "FILMCOLAB_URL": "https://www.filmcolab.net",
           "FILMCOLAB_API_TOKEN": "fc_your_token",
           "FILMCOLAB_EXPORT_DIR": "~/Movies/FilmColab"
         }
       }
     }
   }

``FILMCOLAB_URL`` defaults to ``https://www.filmcolab.net``. ``FILMCOLAB_EXPORT_DIR``
is where ``export_fcpxml`` saves ZIP files (default: the current directory).

Tools
-----

.. list-table::
   :header-rows: 1
   :widths: 30 70

   * - Tool
     - What it does
   * - ``list_storyboards``, ``get_storyboard``
     - Your storyboards (owned or shared) and their details; list by
       ``video_format`` or ``series``
   * - ``create_storyboard``, ``update_storyboard``
     - Create one, or change its title, description, notes or video
       attributes (``video_format``, ``series``, ``tags``, ``target_seconds``,
       ``hook_style``, ``target_publish_date``)
   * - ``get_script``
     - The whole script as md2script markdown, as the editor shows it
   * - ``set_script``
     - Replace the script. The markdown becomes scene and shot cards exactly
       as in the editor: scene N updates scene N, shot M updates shot M, extra
       cards are created and missing ones deleted. Text straight after a scene
       heading gets a ``! SHOT`` marker, as the editor adds one when you type
   * - ``list_cards``
     - Scenes with their shots, including the ids the card tools need
   * - ``create_card``, ``update_card``, ``delete_card``, ``move_card``
     - Targeted edits to single cards; moving takes a shot to another scene
   * - ``get_thumbnail_options``
     - The thumbnail settings (framing, people, background, camera...) and
       their defaults
   * - ``set_card_thumbnail``
     - Set a card's placeholder thumbnail, or clear it to use the camera
       direction's picture
   * - ``export_fcpxml``
     - The Final Cut Pro export ZIP: saved to disk over stdio, base64 over HTTP
   * - ``link_video``, ``list_videos``
     - Link a published YouTube video (URL or id) to a storyboard, or list
       its linked videos with their YouTube links
   * - ``get_shot_list``, ``get_call_sheet``
     - The production lists as JSON

Resources
---------

- ``filmcolab://storyboards/{id}/script``: the script as markdown
- ``filmcolab://storyboards/{id}/cards``: the scenes and shots as JSON

Script round trip
-----------------

The REST endpoints behind ``get_script`` and ``set_script`` can also be used
directly:

- ``GET /api/script/storyboards/{id}/markdown`` returns ``{"markdown": ...}``
- ``PUT /api/script/storyboards/{id}/markdown`` with ``{"markdown": ...}``
  syncs the cards and returns counts (``created``, ``updated``, ``deleted``)
  and any warnings. It needs edit access, and card limits apply.
