Database Schema
===============

MarkdownFilm uses PostgreSQL 15+ hosted at ``192.168.2.3:5433``. The schema is
documented in ``design/database.dbml`` and managed through Alembic migrations.

Overview
--------

The database consists of the following table groups:

Users and Accounts
~~~~~~~~~~~~~~~~~~

- **users**: User accounts with email, username, and password hash
- **accounts**: Subscription tier (free/premium/pro) and Stripe billing info
- **email_verification_tokens**: Secure tokens for email verification flow

Storyboards
~~~~~~~~~~~~

- **storyboards**: Core storyboard (project) entity with title, description, ownership, and what kind of video it is (format, series, tags, target length, hook style, publish date)
- **storyboard_collaborators**: Who a storyboard is shared with, as editor or viewer; one row per (storyboard, user). Ownership is always ``storyboards.user_id``.
- **storyboard_invitations**: Single-use, expiring invitation links for people without an account; accepting one creates a collaborator row
- **published_videos**: The YouTube videos a project became (video id, kind, main flag, title, thumbnail, publish date, length)
- **video_stats**: A published video's numbers by day (views, likes, comments, impressions, click-through rate and more), from YouTube, typed or from a Studio CSV
- **video_changes**: Title and thumbnail changes of a published video, found at the daily fetch or logged by hand
- **channel_learnings**: A user's own wording of what their channel has learned, sent to AI agents instead of the summary built from the numbers
- **job_runs**: Which day each scheduled job (such as the daily stats fetch) last ran, so it runs once across workers
- **project_stage_changes**: Each move of a project between workflow stages, with who and when
- **workflow_templates**: A user's own list of workflow steps for new projects (none: the default steps)
- **script_templates**: A user's own script templates, saved from a project (FilmColab's templates are files)
- **project_steps**: Each project's workflow steps, copied from the template, with status, who did it, when, a link and a note

Cards
~~~~~

- **cards**: Scenes, shots, and notes with markdown content, duration, camera direction, and for shots a ``shot_status`` (planned, filmed, edited), ``shoot_note`` and ``filmed_at`` (when it was last marked Filmed). Uses ``parent_card_id`` for scene/shot hierarchy.
- **footage_summaries**: What the Final Cut panel's Footage tab found for a project, as numbers only: totals and each shot's coverage, take count and keeper seconds. One row per project
- **card_images**: Images attached to cards (placeholder or uploaded)
- **card_versions**: Version history for premium/pro users

Characters and Cast
~~~~~~~~~~~~~~~~~~~

- **characters**: Named characters with descriptions, scoped to user or storyboard
- **actors**: Real actors with contact information
- **character_actors**: Maps actors to characters per storyboard
- **card_cast**: Assigns characters to specific cards

Metadata
~~~~~~~~

- **locations**: Filming locations with addresses
- **card_locations**: Assigns locations to cards
- **props**: Production props with descriptions
- **card_props**: Assigns props to cards with quantities

Scenes
~~~~~~

- **scenes**: Named scene groups within a storyboard
- **scene_cards**: Assigns cards to scenes with ordering

Comments
~~~~~~~~

- **card_comments**: Per-card comments (threaded, pro feature)
- **comments**: Storyboard comment threads, pinned to a passage of the script,
  or made at the playhead in the edit companion (``card_id``,
  ``offset_seconds``, ``sequence_seconds``, ``sequence_name``)
  (offsets and quoted text), with replies (``parent_id``) and resolved state

Export
~~~~~~

- **export_history**: Tracks exports (FCPXML, PDF, JSON) per storyboard

Entity Relationship Summary
---------------------------

::

    users 1--* accounts
    users 1--* storyboards
    users 1--* email_verification_tokens
    storyboards 1--* storyboard_collaborators
    storyboards 1--* cards
    storyboards 1--* scenes
    storyboards 1--* comments
    storyboards 1--* export_history
    cards 1--* card_images
    cards 1--* card_versions
    cards 1--* card_cast
    cards 1--* card_locations
    cards 1--* card_props
    cards 1--* card_comments
    cards *--1 cards (parent_card_id)
    characters 1--* character_actors
    characters 1--* card_cast
    actors 1--* character_actors
    locations 1--* card_locations
    props 1--* card_props
    scenes 1--* scene_cards

Migrations
----------

Database schema changes are managed with Alembic. Migration files are stored in
the ``alembic/`` directory at the project root.

To create a new migration::

    alembic revision --autogenerate -m "description of change"

To apply all pending migrations::

    alembic upgrade head

To downgrade one revision::

    alembic downgrade -1

Migration documentation is maintained in ``design/migrations/``.

The full schema definition in DBML format is kept in ``design/database.dbml``.
