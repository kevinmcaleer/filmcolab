Architecture
============

MarkdownFilm follows a layered architecture built on FastAPI with clear
separation of concerns.

Project Structure
-----------------

::

    filmcolab/
    +-- app/
    |   +-- api/            # FastAPI route handlers (endpoints)
    |   |   +-- auth.py          # Authentication endpoints
    |   |   +-- cards.py         # Card CRUD and hierarchy
    |   |   +-- characters.py    # Character management
    |   |   +-- comments.py      # Storyboard comments
    |   |   +-- export.py        # FCPXML and JSON export
    |   |   +-- lists.py         # Production list generation
    |   |   +-- metadata.py      # Locations, props, cast metadata
    |   |   +-- placeholders.py  # Placeholder image generation
    |   |   +-- script.py        # Script rendering to PDF
    |   |   +-- storyboards.py   # Storyboard CRUD
    |   |   +-- web.py           # HTML page routes (Jinja2)
    |   |   +-- websocket.py     # WebSocket for real-time collaboration
    |   |   +-- schemas.py       # Shared Pydantic schemas
    |   +-- models/         # SQLAlchemy ORM models
    |   |   +-- user.py          # User and Account models
    |   |   +-- storyboard.py    # Storyboard model
    |   |   +-- card.py          # Card model (scenes, shots, notes)
    |   |   +-- character.py     # Character and Actor models
    |   |   +-- comment.py       # Comment model
    |   |   +-- production.py    # Location and Prop models
    |   |   +-- scene.py         # Scene grouping model
    |   |   +-- export.py        # Export history model
    |   |   +-- database.py      # Database session and engine
    |   +-- services/       # Business logic layer
    |   |   +-- auth.py               # Auth and JWT logic
    |   |   +-- card_order.py         # Cards in story order (scene, then its shots)
    |   |   +-- email.py              # Email verification service
    |   |   +-- fcpxml_generator.py   # Final Cut Pro XML export
    |   |   +-- list_generators.py    # Shot list, call sheet generation
    |   |   +-- placeholder_generator.py  # Placeholder image creation
    |   |   +-- scene_migration.py    # Lazy scene hierarchy migration
    |   |   +-- websocket_manager.py  # WebSocket connection manager
    |   +-- static/         # CSS, JS, and image assets
    |   +-- templates/      # Jinja2 HTML templates
    +-- alembic/            # Database migration scripts
    +-- config/             # Application configuration
    +-- design/             # Design documents (DBML, epics)
    +-- tests/              # Test suite

Technology Stack
----------------

- **Web Framework**: FastAPI with Uvicorn ASGI server
- **Database**: PostgreSQL 15+ via SQLAlchemy 2.0 ORM
- **Migrations**: Alembic for schema versioning
- **Authentication**: JWT tokens via python-jose, bcrypt password hashing
- **Templates**: Jinja2 for server-side HTML rendering
- **UI Framework**: Bootstrap for responsive layout
- **Real-time**: WebSockets for live collaboration
- **Email**: FastAPI-Mail with SMTP (Office 365)
- **Payments**: Stripe for subscription management
- **Markdown**: markdown2 for script content rendering
- **Image Generation**: Pillow for placeholder images
- **Export**: FCPXML 1.11 for Final Cut Pro integration

Key Design Patterns
-------------------

Layered Architecture
~~~~~~~~~~~~~~~~~~~~

1. **API Layer** (``app/api/``): Route handlers validate input, call services,
   return responses. Uses Pydantic schemas for request/response validation.

2. **Service Layer** (``app/services/``): Contains business logic, independent
   of HTTP concerns. Handles complex operations like FCPXML generation and
   scene migration.

3. **Model Layer** (``app/models/``): SQLAlchemy ORM models define the database
   schema. The ``database.py`` module manages sessions and engine configuration.

Real-time Collaboration
~~~~~~~~~~~~~~~~~~~~~~~

WebSocket connections enable multiple users to edit the same storyboard
simultaneously. The ``WebSocketManager`` service tracks active connections per
storyboard and broadcasts changes (card updates, reorders, comments) to all
connected clients.

Hierarchical Card Model
~~~~~~~~~~~~~~~~~~~~~~~

Cards use a parent-child relationship for scene/shot hierarchy:

- **Scene cards** have ``parent_card_id = NULL`` and act as containers
- **Shot cards** reference a parent scene via ``parent_card_id``
- **Note cards** can exist at either level

A lazy migration service automatically converts flat card lists into the
hierarchical structure when a storyboard is first loaded.

``Card.position`` is scoped: scenes are numbered among scenes, and shots and
notes within their scene, so ordering a whole storyboard by position mixes
scenes up. Anything that reads every card in order (exports, the production
lists, ``GET /api/storyboards/{id}/cards``) uses
``app.services.card_order.ordered_cards``, which runs the lazy migration and
returns each scene followed by its shots and notes (issue #58).

Sessions and tokens
~~~~~~~~~~~~~~~~~~~

Logging in gives a login (access) token that lasts 15 minutes
(``ACCESS_TOKEN_EXPIRE_MINUTES``). The login page then calls
``POST /api/auth/session``, which sets ``fc_refresh``: an httpOnly,
``SameSite=Strict`` cookie on ``/api/auth`` holding a 14-day refresh token
(``REFRESH_TOKEN_EXPIRE_DAYS``). ``app.js`` swaps it for a new login token at
``POST /api/auth/refresh`` a few minutes before the old one runs out, and once
more if a request still gets a 401, so an editor in use never drops to the
login page. Each refresh renews the cookie too (issue #94).

Every login, display and refresh token carries the user's ``token_version``
(claim ``tv``). Changing the password, or **Log out everywhere** on the
profile page (``POST /api/auth/logout-everywhere``), raises it, which turns
away every older token on every device; a password change gives the browser
that made it a fresh cookie. Tokens made before #94 have no claim and count as
version 0. Personal API tokens are separate and are revoked one by one.

uvicorn logs WebSocket URLs, which can carry ``?token=``;
``app/services/log_redaction.py`` blanks the value in its logs.

The project page's script
~~~~~~~~~~~~~~~~~~~~~~~~~

``app/static/js/storyboard_detail.js`` is built from the parts in
``app/static/js/storyboard/`` (``page.js``, ``sheet.js``, ``editor.js``,
``realtime.js`` and so on) by ``python scripts/build_storyboard_js.py``
(issue #68). The parts are classic scripts that share globals, joined in the
order the build script lists, so the browser still makes one request for
them. Edit a part, then rebuild; ``tests/test_storyboard_js_build.py`` fails
when the built file is out of date.

Buttons in ``storyboard_detail.html`` name their handler with
``data-page-action`` (and an argument with ``data-page-arg``) instead of an
inline ``onclick``; one listener in ``page.js`` calls it.

Storyboard access
~~~~~~~~~~~~~~~~~

``app/services/access.py`` holds the one rule for who may see or change a
storyboard (issue #61). ``get_storyboard_role`` returns owner, editor, viewer
or nothing and raises no errors, so WebSocket handlers use it too.
``get_user_storyboard`` raises 404 or 403 for REST endpoints, with
``require_editor`` or ``require_owner`` for writes. An endpoint with a card id
in its path uses ``get_card_with_access``, which also checks that the card
belongs to that storyboard.

Subscription-based Feature Access
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

API endpoints use decorators to enforce account-level access (Free, Premium,
Pro), allowing feature gating based on the user's subscription tier managed
through Stripe.

Speed budget
------------

``npm run speed`` (``tests/speed/budget.js``) opens the projects page and a
project in Chromium against a running FilmColab and fails when either needs
more requests, more API calls, more script or more time than
``tests/speed/budget.json`` allows. CI runs it as the ``speed`` job. It needs
what ``npm run a11y`` needs (see :doc:`accessibility`)::

    BASE_URL=http://localhost:8000 npm run speed

Requests and sizes count only what FilmColab itself serves and do not vary
between runs, so those budgets sit just above the measured numbers. To let a
page grow on purpose, raise its number in the JSON in the same pull request
and say why.
