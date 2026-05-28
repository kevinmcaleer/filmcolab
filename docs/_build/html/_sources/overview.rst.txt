Overview
========

What is MarkdownFilm?
---------------------

MarkdownFilm (also called FilmColab) is a web-based collaborative filmmaking
platform designed for writers, directors, and production teams. It helps lay
out ideas, scripts, storyboards, shot lists, call sheets, and production
schedules — all in one place.

Key Features
------------

Collaborative Storyboarding
   Multiple users can work together in real-time on storyboards. Changes are
   broadcast via WebSockets so every collaborator sees updates instantly.

Card-Based System
   The core content model is built around Cards — individual units of story,
   scene, or shot information that can be arranged, reordered, and annotated.

Markdown / md2script Integration
   Script content is authored in Markdown and converted to a formatted script
   format via the md2script pipeline. This keeps authoring lightweight while
   producing professional output.

Final Cut Pro XML Export
   Productions can export their shot lists and sequences directly to FCP XML
   for seamless handoff to the editing suite.

Shot Lists, Call Sheets, and Props Lists
   Automated list generation from card metadata. The service layer compiles
   shot lists, call sheets, and props lists from scene and card data.

Account Tiers
   Three account tiers are supported:

   - **Free** — limited productions and collaborators
   - **Premium** — expanded productions, more collaborators, export features
   - **Pro** — unlimited productions, team management, API access

Technology Stack
----------------

- **Backend:** FastAPI (async), SQLAlchemy 2.0, Alembic migrations
- **Frontend:** Bootstrap 5, Jinja2 templates, Vanilla JS + WebSocket client
- **Database:** PostgreSQL (production), SQLite (development/testing)
- **Real-time:** WebSocket manager for live collaboration
- **Deployment:** Docker Compose with Nginx reverse proxy
