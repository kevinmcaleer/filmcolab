Deployment
==========

FilmColab runs in a Docker container built from each merge to ``main``. With
Watchtower on, the server picks up every merged change on its own.

Docker Compose (production)
---------------------------

``docker-compose.yml`` runs the ``app`` container and a ``cloudflared``
tunnel. The app runs the published image
``ghcr.io/kevinmcaleer/filmcolab:main``, which
``.github/workflows/image.yml`` builds (for x86 and Arm) after every merge to
``main`` that passes CI. Each build is also tagged ``main-<commit>``. Start or
update it with::

    docker compose pull && docker compose up -d

``docker compose up -d --build`` still builds the image from your checkout
instead, for trying a change before it is merged.

On start the container runs ``scripts/docker-entrypoint.sh``, which brings
the schema up to date (``python -m app.services.database_setup``) and then
starts uvicorn. An empty database gets every table from the models and is
stamped at the latest Alembic revision; an existing database is upgraded
with ``alembic upgrade head``, so a new image migrates the database itself.
``cloudflared`` waits for the app's healthcheck (``GET /api/health``).

The app runs a **single uvicorn worker** (``UVICORN_WORKERS=1``). The
collaboration and teleprompter WebSocket rooms live in process memory, so
every device on a storyboard must reach the same process; with several
workers a laptop and a paired phone can land in different rooms and the
teleprompter remote control stops working. One async worker comfortably
serves this app's traffic. Raising the worker count needs the rooms backed
by a shared broker (for example Redis pub/sub) first.

Updating on its own
-------------------

To have the server follow ``main``, so a merged pull request is live a few
minutes later without a rebuild, do this once on the server:

1. The repository is private, so its image is too. Create a GitHub personal
   access token (classic) with only the ``read:packages`` scope and sign in
   with it::

       echo <token> | docker login ghcr.io -u kevinmcaleer --password-stdin

   That writes ``~/.docker/config.json``, which Watchtower reads to pull. If
   you run ``docker compose`` as another user (or with ``sudo``), set
   ``DOCKER_CONFIG_FILE`` in ``.env`` to that user's ``config.json``.

2. Add to ``.env``::

       COMPOSE_PROFILES=autoupdate

3. Run ``docker compose pull && docker compose up -d``.

That starts a ``watchtower`` container, which checks for a new ``:main``
every 5 minutes, restarts only the FilmColab app container on it (never
``cloudflared``), and removes the old image.
``curl https://www.filmcolab.net/api/health`` shows the running build as
``"version": "main-<commit>"``, and so does the page footer, next to
**What's new**. Each update closes open WebSocket rooms for a moment;
browsers and paired teleprompters reconnect on their own.

To hold one build, set ``FILMCOLAB_TAG=main-<commit>`` in ``.env`` and remove
``COMPOSE_PROFILES``; remove both lines to follow ``main`` again.

Environment Variables
---------------------

Configure the following environment variables for production:

.. list-table::
   :header-rows: 1
   :widths: 30 70

   * - Variable
     - Description
   * - ``SECRET_KEY``
     - Strong random key for JWT signing
   * - ``DATABASE_URL``
     - PostgreSQL connection string
   * - ``DEBUG``
     - Set to ``False`` in production
   * - ``ALLOWED_ORIGINS``
     - Comma-separated list of allowed CORS origins
   * - ``MAIL_USERNAME``
     - SMTP username for email verification
   * - ``MAIL_PASSWORD``
     - SMTP password
   * - ``MAIL_FROM``
     - Sender email address
   * - ``MAIL_SERVER``
     - SMTP server hostname
   * - ``MAIL_PORT``
     - SMTP port (typically 587)
   * - ``APP_BASE_URL``
     - Public URL of the application (default ``https://www.filmcolab.net``); the
       teleprompter QR code and email links use it
   * - ``MD2SCRIPT_URL``
     - Empty (default) renders script PDFs in the app. Set it to an md2script
       ``/convert-text`` URL to use that service instead
   * - ``UVICORN_WORKERS``
     - Number of uvicorn worker processes. Keep at ``1`` (the default):
       WebSocket rooms are in process memory
   * - ``STRIPE_SECRET_KEY``
     - Stripe API secret key for payments
   * - ``STRIPE_WEBHOOK_SECRET``
     - Stripe webhook signing secret

Database Setup
--------------

The application connects to PostgreSQL at ``192.168.2.3:5433`` by default.

1. Create the database and user::

    CREATE DATABASE markdownfilm;
    CREATE USER markdownfilm_user WITH PASSWORD 'your-password';
    GRANT ALL PRIVILEGES ON DATABASE markdownfilm TO markdownfilm_user;

2. Run migrations::

    alembic upgrade head

Production Checklist
--------------------

- Set a strong ``SECRET_KEY`` (at least 32 characters)
- Set ``DEBUG=False``
- Configure CORS ``ALLOWED_ORIGINS`` for your domain
- Set up SMTP credentials for email verification
- Configure Stripe keys for payment processing
- Ensure PostgreSQL is accessible and migrations are applied
- Set up TLS/SSL termination (via reverse proxy)
- Configure log aggregation for the ``python-json-logger`` output

See ``design/deployment_tasks.md`` for the latest deployment steps and requirements.
