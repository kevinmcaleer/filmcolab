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
is where ``export_fcpxml`` and ``export_keynote`` save their files (default:
the current directory).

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
     - The whole script as md2script markdown, exactly as written, comments
       included
   * - ``set_script``
     - Replace the script, which is kept exactly as given. Scene and shot cards
       are matched to it by content, as in the editor: unchanged and moved
       cards keep their ids and pictures, changed ones are updated, new ones
       created and missing ones deleted. Text in no shot (straight after a
       scene heading, or above the first one) gets a ``! SHOT`` marker, as the
       editor adds one when you type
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
   * - ``get_workflow``
     - Where a video is: its stage, every move between stages and its
       workflow steps (agent steps included)
   * - ``set_stage``
     - Move a video to another stage: develop, script, storyboard, rehearse,
       shoot, edit, publish or learn
   * - ``list_steps``, ``update_step``
     - The workflow steps, and start (``running``), finish (``done``), skip,
       flag for you (``waiting``) or reopen (``todo``) one by id or key, with
       an optional ``output_url`` and ``note``. Steps finished this way show
       on the workflow map as done by the token's name
   * - ``set_shot_status``
     - Mark a shot ``planned``, ``filmed`` or ``edited``, with a note
   * - ``get_edit_checklist``
     - Everything left to do in the edit: open notes on the video's cuts
       (cut, time and author), shots that need a pickup and shots the Final
       Cut panel found no footage for (kind ``footage``), with a link to each
   * - ``list_ideas``, ``add_idea``, ``update_idea``
     - The ideas bank: best, open, drafts, done or all, sorted and filtered;
       add an idea as a draft, or change one
   * - ``start_project_from_idea``
     - Make a storyboard in Develop from an idea, carrying its text, series,
       topics, pillar and audience over
   * - ``get_creative_direction``
     - Read first: the video's creative direction with the channel profile's
       defaults filled in, which fields are locked, and the decision log
   * - ``update_creative_direction``, ``add_decision``
     - Fill in fields that are not locked (a locked one is refused), and add
       a row to the decision log credited to the token's name
   * - ``list_documents``, ``read_document``
     - The video's documents (brief, research, outline, hook, fact check,
       blog post and the rest) with one line summaries, and one by kind or id
   * - ``write_document``, ``add_note``
     - Save the whole document of a kind (earlier text stays in its history)
       and finish the workflow step of the same key; or add a free-form note
   * - ``add_findings``, ``list_findings``, ``update_finding``
     - Post a pass of script review notes or fact checks, each quoting the
       script text it is about so it shows on that line (earlier open ones
       close: fixed where the text has gone); list them with whether each is
       still in the script; mark one fixed or dismissed
   * - ``get_publish_pack``, ``add_required_mention``
     - The blog post, description, social posts and newsletter in the order
       to write them with their state, and each required mention (a
       sponsor's product name or link) met or missing in each place; add one
       from a sponsor brief
   * - ``set_impact_score``
     - Record the verdict (ship or revise), overall score and dimensions.
       Revise holds the Publish steps and documents for agents until a later
       score says ship or the creator lets it through
   * - ``get_channel_learnings``
     - What the channel's published videos say so far: best and weakest
       formats, lengths and hook styles with sample sizes, and the top videos,
       as ``text`` (the user's own wording when they edited it) and ``data``.
       Under five measured videos it says there is not enough data
   * - ``get_video_stats``
     - A storyboard's main video with its numbers by day, at 24 hours, 7 days
       and 28 days, and its title and thumbnail changes
   * - ``get_slides``
     - The project's slide markdown as written, how many slides and the
       animation style the deck gets
   * - ``set_slides``
     - Write the whole deck, or one slide with ``slide_number`` (one more than
       the count adds a slide at the end). The deck before is always kept in
       History, so it can be put back
   * - ``list_slide_styles``
     - The built-in slide styles and your own, with your default
   * - ``export_keynote``
     - The Keynote (.key) file, 16:9 or 4:3: saved to disk over stdio, base64
       over HTTP, with ``slides_page`` (the Slides page, whose Download menu
       gets the same file) and any ``missing_pictures``. Ticks the Make the
       slides step

Reporting progress
------------------

The workflow tools let an agent keep the workflow board and map up to date as
it works (issue #200). They use the same role checks as the web app: a
viewer's token can read the workflow but not change it. Name the token after
the agent (for example *Claude Code*), because steps it finishes are credited
to that name on the workflow map. REST equivalents:
``PUT /api/storyboards/{id}/stage``, ``GET /api/storyboards/{id}/stage-history``,
``GET /api/storyboards/{id}/steps?include_hidden=true``,
``PUT /api/storyboards/{id}/steps/{step_id}`` and
``PUT /api/storyboards/{id}/cards/{card_id}`` with ``shot_status``.

A sample prompt that walks a video through the stages:

.. code-block:: text

   Use FilmColab. Create a storyboard called "Pico W robot arm" with format
   build, series "Robots" and a target length of 600 seconds. Call
   update_step on "research" with status running, research the topic, then
   mark it done with a note of the three sources you used. Do the same for
   "outline" and "draft_script": write the script with set_script, and link
   the draft step to /storyboards/<id>. Then set_stage to storyboard and
   update_step "finish_script" to waiting, so I know it is my turn. When I say
   I have filmed a shot, call set_shot_status with filmed and my note. When
   every shot is filmed, set_stage to edit.

Running your video pipeline into FilmColab
------------------------------------------

A pipeline of agents that wrote numbered notes into an Obsidian production
folder can write into a project instead (epic #464). Each stage's note is a
document of a kind, and the ``00 Creative Direction`` note is the project's
creative direction:

.. list-table::
   :header-rows: 1
   :widths: 35 30 35

   * - Vault note
     - Document kind
     - Workflow step finished
   * - 00 Creative Direction
     - ``get_creative_direction``, ``update_creative_direction``, ``add_decision``
     -
   * - 01 Script
     - the script: ``get_script``, ``set_script``
     -
   * - 02 Shot List, 03 Graphics, 05 Build Log
     - ``shot_list``, ``graphics``, ``build_log``
     -
   * - 04 Research, 08 Outline
     - ``research``, ``outline``
     - research, outline
   * - 06 Talking Points, 07 Brief, 09 Hook, 10 Thumbnail
     - ``talking_points``, ``brief``, ``hook``, ``thumbnail``
     -
   * - 11 Script Review, 12 Fact Check, 13 Impact Score
     - ``script_review``, ``fact_check``, ``impact_score``
     -
   * - 14 YouTube Description, 15 Blog Post, 16 Social Posts, 17 Newsletter
     - ``description``, ``blog_post``, ``social_posts``, ``newsletter``
     - description, blog_post, social_posts, newsletter

Script review and fact check findings belong on the script's lines: post
them with ``add_findings`` (each ``quote`` exact script text). A
``fact_check`` document written with a table (``Claim``, ``Verdict``,
``Source``, ``Note`` columns) also becomes findings, leaving out claims whose
verdict is OK or verified, and an ``impact_score`` document with
``VERDICT: SHIP`` or ``REVISE`` and ``Overall: 73/100`` lines becomes the
score. They show in the script's **Checks** tab, where each can be rewritten,
marked fixed or dismissed; the stage bar shows how many are left beside
Script and *Held* beside Publish while a Revise holds it.

The publish pack is written in order: blog post, description, social posts,
newsletter. ``get_creative_direction`` returns ``required_mentions`` (a
sponsor's product name or link and where it must appear) and
``get_publish_pack`` checks them; the Documents page's **Publish pack**
shows the same, and downloads the blog post as a Jekyll draft
(``published: false``) for the site's ``_posts`` folder.

Make an API token named after the pipeline (for example *Claude pipeline*):
documents and decisions it writes show that name, marked as your assistant.
A version of the pipeline prompt that targets FilmColab in place of vault paths:

.. code-block:: text

   Use FilmColab for this video, not files on disk. The project is storyboard
   <id>; if there is none yet, create_storyboard with the working title.

   Before every stage, call get_creative_direction and honour it. Locked fields
   are my decisions: never contradict them. When a stage settles something,
   call add_decision with what and why. Use update_creative_direction for the
   title shortlist, pillar, audience, hook and thumbnail concept you propose.

   Run the stages in order. Each one reads what it needs with read_document
   (and get_script) and saves its whole output with write_document:
   1. brief, 2. talking_points, 3. research, 4. outline, 5. hook,
   6. thumbnail, 7. the script with set_script, 8. script_review,
   9. fact_check (and its claims with add_findings), 10. a revision of the script with set_script,
   11. impact_score with set_impact_score too, then if the verdict is SHIP: 12. blog_post,
   13. description, 14. social_posts, 15. newsletter.
   If the impact score says REVISE, stop after it and tell me why.
   Mark a stage's document done only when it is final. Report progress with
   update_step and set_stage as you go.

Bringing your vault across
~~~~~~~~~~~~~~~~~~~~~~~~~~

To start from what the vault already holds (issue #461), use **Import** on
the Ideas page to pick the ``Ideas`` folder, and **Import** on the Projects
page to pick a production folder (one video) or a folder of them. Nothing
changes until you press Import: first a list says what each note becomes.

- An idea note keeps its status (``Open``, ``🧠 Draft``, ``🔄 In Progress``,
  ``✅ Done``, Paused and Sleeping as open, Duplicate as dropped), rating,
  priority, rank, starred, topics, pillar, audience, difficulty, series and
  date, whichever way the keys are spelt and whether values are lists.
- In a production folder the note's name decides: ``01 Script`` is the
  script, ``00 Creative Direction`` fills the creative direction (the working
  title locked), its decision log becomes decisions and the note is kept as a
  note, ``Nav`` notes are left out, and the rest become documents of their
  kind. Unnumbered notes, and a second note of a kind, become notes.
- Pictures the notes show (``![[wiring.png]]``) are uploaded with them when
  they are in the folder picked; a missing one is listed.
- Importing again updates what the last import made (keeping the text it
  replaces as a version) or, if you choose, leaves it alone. Decisions are
  not added twice.

The same thing is ``POST /api/import/obsidian`` with ``what`` (ideas or
production), ``files`` (each ``{path, text}`` for a note or ``{path, data}``
with base64 for a picture), ``on_existing`` and ``dry_run``.

The Build stage
~~~~~~~~~~~~~~~

Build videos get a **Build** stage between Storyboard and Rehearse (issue
#460); any other project can turn it on, or a build video off, under Edit
project. Its page lists the build steps (electronics, print, code, wire up,
test, editable in the workflow steps like any other), what the video needs
set against what would be nice to have, the parts and links from the script,
and the Build log. ``set_stage`` accepts ``build``.

Quick notes while you build and film
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

The pencil button beside the stages, on every page of a project and on the
phone shoot list, takes a quick note (issue #456): type it, press Enter. It
goes to the project's Script notes or Build log document, so the pipeline's
agents read it there with ``read_document``. With no signal the note waits
on the phone and is sent when the connection comes back. The note box's code
is fetched the first time the pencil is pressed, to keep project pages light,
so open it once with a connection before heading somewhere without one. Each note can then
go into the script as a to-do (``[TODO ...]``) in a section or a
``// Note:`` on a shot, or be ticked as done; script notes not yet dealt with
are counted beside Script in the stage bar.

Planning on the calendar
~~~~~~~~~~~~~~~~~~~~~~~~

The content calendar (**Calendar** on the workflow board, issue #459) puts
each project on its publish date, by month or as a list, with the fortnights
that have no video yet marked as empty slots. Pick an idea for an empty slot
to pencil it in without making a project. **Schedule** sets how many days
before publishing each stage is due (a two week rhythm to start with) and
how often you publish; the board and the stage bar then show each stage's
due date and mark a late one. Moving a publish date asks whether the due
dates move too. An embargo holds a time and a note, such as *publish the
moment it lifts*. **Add to your calendar** gives a private link your
calendar app can subscribe to.
Slides
------

The slide tools let an agent write a project's Keynote deck (issue #450).
They use the web app's role checks: a viewer's token can read the slides but
not write them. Every ``set_slides`` keeps the deck it replaces as a version,
so a person can put it back from **History** on the Slides page. Slides are
the slide markdown described in :doc:`features` (``---`` between slides,
``# Title``, ``## Subtitle``, bullets, ``![](shot:<card id>)`` for a shot's
picture). REST: ``GET`` and ``PUT /api/storyboards/{id}/slides`` (with
``keep_version``), ``GET /api/slide-styles`` and
``GET /api/storyboards/{id}/slides/keynote?aspect=16:9``.

A sample prompt that drafts a deck from the approved script:

.. code-block:: text

   Use FilmColab. Call get_script on storyboard <id>; it is approved. Draft
   slides for it with set_slides: a title slide from the video's title with a
   one-line subtitle, then one slide per ### section with no more than four
   short bullets taken from its // On screen: cues and lists. Don't write
   transitions or builds, the deck's style adds them. Put each slide's talking
   point in its notes. Then, for each slide, tell me which shot it goes with
   and the line to add there, such as "// Slide: What you need". Finally call
   export_keynote and give me the slides_page link.

Taking a project back out
~~~~~~~~~~~~~~~~~~~~~~~~~

**Download as notes** in a project's menu (issue #462) gives a zip with one
folder in the vault's shape: ``00 Creative Direction``, ``01 Script``, each
document under its number, notes by their titles and the pictures they
show in ``attachments``, each file with front matter (tags, series, topics,
date). Drop the folder into the vault to keep it as an archive; importing
it again gives back an equal project.

Learning from published videos
------------------------------

Before planning a new video, an agent can call ``get_channel_learnings`` and
use what it says (issue #206). The text is built from the Performance page's
numbers (views at 28 days after publishing) and always carries its sample
sizes; the user can edit it on the Performance page, and then agents get
their wording instead. Retention by scene is not in it yet. REST:
``GET``, ``PUT`` and ``DELETE /api/performance/learnings``.

.. code-block:: text

   Use FilmColab. Call get_channel_learnings and tell me which format, length
   and hook style have done best, then outline a build video about a Pico W
   robot arm that follows them. If it says there is not enough data, say so
   and outline it anyway.

Resources
---------

- ``filmcolab://storyboards/{id}/script``: the script as markdown
- ``filmcolab://storyboards/{id}/cards``: the scenes and shots as JSON

Script round trip
-----------------

The REST endpoints behind ``get_script`` and ``set_script`` can also be used
directly:

- ``GET /api/script/storyboards/{id}/markdown`` returns ``{"markdown": ...}``,
  the script as written
- ``PUT /api/script/storyboards/{id}/markdown`` with ``{"markdown": ...}``
  stores the script, syncs the cards and returns counts (``created``,
  ``updated``, ``deleted``) and any warnings. It needs edit access, and card
  limits apply; the script is stored even when the limit stops a card. Add
  ``"keep_version": true`` to keep the script it replaces in History even
  when the last version is recent.
- ``GET /api/export/storyboards/{id}/markdown`` downloads the script as a
  ``.md`` file
