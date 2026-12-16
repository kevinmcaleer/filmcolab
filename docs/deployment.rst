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

The app compresses pages, scripts, styles and API answers itself (gzip), so
it is quick on a local network with no proxy in front. Static files asked
for with ``?v=`` are sent with ``Cache-Control: public, max-age=31536000,
immutable``: the value changes whenever a static file changes, so a browser
or Cloudflare can keep each one until the next update. Media and the MCP
stream are sent as they are (``app/services/static_serving.py``).

The app runs a **single uvicorn worker** (``UVICORN_WORKERS=1``). The
collaboration and teleprompter WebSocket rooms live in process memory, so
every device on a storyboard must reach the same process; with several
workers a laptop and a paired phone can land in different rooms and the
teleprompter remote control stops working. One async worker comfortably
serves this app's traffic. Raising the worker count needs the rooms backed
by a shared broker (for example Redis pub/sub) first.

The app runs as an unprivileged ``app`` user (uid 1000). The entrypoint
starts as root only long enough to give that user the uploads volume
(including files that older images wrote as root), then drops to ``app``
with ``setpriv`` before migrating and starting uvicorn. The image holds the
app's own requirements (``requirements-app.txt``) and ffmpeg, without a
compiler, tests or docs. Logs go to stderr: read them with
``docker compose logs app``.

On your own machine
-------------------

``docker-compose.dev.yml`` runs the app with its own Postgres 16, the code
mounted into the container and uvicorn reloading on every save. No tunnel and
no auto-update::

    docker compose -f docker-compose.dev.yml up

Then open ``http://localhost:8000``. The database lives in the ``dev_db``
volume; ``docker compose -f docker-compose.dev.yml down -v`` starts afresh.

Updating on its own
-------------------

To have the server follow ``main``, so a merged pull request is live a few
minutes later without a rebuild, do this once on the server (the image is
public, so no ``docker login`` is needed):

1. Add to ``.env``::

       COMPOSE_PROFILES=autoupdate

2. Run ``docker compose pull && docker compose up -d``.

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
   * - ``JWT_SECRET_KEY``
     - Strong random key that signs login tokens; the app won't start without it
   * - ``SECRET_KEY``
     - Strong random key that signs shot-picture links (falls back to ``JWT_SECRET_KEY``)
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
   * - ``YOUTUBE_API_KEY``
     - Optional YouTube Data API key (no sign-in scopes). Without it a linked
       video's title and thumbnail come from YouTube's oEmbed; with it the
       publish date and length are filled in too, and the public views, likes
       and comments of every linked video are fetched once a day (each worker
       checks hourly; a row in ``job_runs`` makes sure only one of them runs
       it). The Data API's default quota is 10,000 units a day; the daily
       fetch costs one unit per 50 videos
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

Review cuts and video storage
-----------------------------

Cuts uploaded for client review (epic #252) are processed by ``ffmpeg`` in
the image, on one background thread. They arrive in chunks of
``CUT_CHUNK_SIZE`` (50 MB by default) because a Cloudflare tunnel refuses
request bodies over 100 MB, up to ``CUT_MAX_SIZE`` (20 GB) per file.

By default the source, proxy, poster and filmstrip are kept on the uploads
volume under ``cuts/`` and the app streams the proxy with HTTP range
requests. Set ``MEDIA_STORAGE=s3`` to keep them in an S3-compatible bucket
instead; the app then answers each media request with a presigned URL valid
for ``MEDIA_URL_HOURS``, so the browser plays the video straight from the
bucket::

    MEDIA_STORAGE=s3
    MEDIA_S3_BUCKET=filmcolab-cuts
    MEDIA_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
    MEDIA_S3_REGION=auto
    MEDIA_S3_ACCESS_KEY=...
    MEDIA_S3_SECRET_KEY=...

**Serving video through Cloudflare (checked December 2026).** Cloudflare's
`Delivering videos with Cloudflare
<https://developers.cloudflare.com/fundamentals/reference/policies-compliances/delivering-videos-with-cloudflare/>`_
page says Free, Pro and Business sites may not stream video through the CDN,
and that this covers Cloudflare Tunnel traffic too; a site that "appears to be
serving videos or a disproportionate amount of large files" can be
restricted. Video is allowed through paid products such as Stream, or from a
grey-clouded (not proxied) host. So with the tunnel, local storage is fine for
trying the feature, but real client reviews should use ``MEDIA_STORAGE=s3``
with an R2 bucket (presigned R2 URLs go to ``r2.cloudflarestorage.com``, not
through the tunnel or the CDN) or another S3 provider.

Transcribing cuts
-----------------

A cut's transcript (issue #440) is made on this server by `faster-whisper
<https://github.com/SYSTRAN/faster-whisper>`_, Whisper running on the CPU
with int8 weights. ffmpeg pulls the audio out of the stored source as 16 kHz
mono WAV, and a background thread of its own transcribes it, so neither web
requests nor new uploads wait. No API key is needed and the audio never
leaves the server.

.. code-block:: bash

    TRANSCRIBE_ENGINE=faster-whisper   # or off, to turn transcription off
    TRANSCRIBE_MODEL=base              # tiny, base, small, medium or large-v3

The model is downloaded from huggingface.co the first time a cut is
transcribed and kept in the Hugging Face cache, so the server needs to reach
that host once. ``base`` takes a few minutes for a ten minute cut on a
modern CPU; ``small`` is more accurate and about three times slower. With
``TRANSCRIBE_ENGINE=off`` the Transcript tab says transcription is turned off
and nothing is downloaded. Transcripts that were waiting or running when the
app stopped are picked up again when it starts.

Production Checklist
--------------------

- Set strong ``JWT_SECRET_KEY`` and ``SECRET_KEY`` values (at least 32 characters)
- Set ``DEBUG=False``
- Configure CORS ``ALLOWED_ORIGINS`` for your domain
- Set up SMTP credentials for email verification
- Configure Stripe keys for payment processing
- Ensure PostgreSQL is accessible and migrations are applied
- Set up TLS/SSL termination (via reverse proxy)
- Read the app's logs with ``docker compose logs app``: it logs to stderr only

See ``design/deployment_tasks.md`` for the latest deployment steps and requirements.

The AI coach's master key
-------------------------

The coach (epic #636) keeps each person's AI provider key encrypted in the
database. The key that locks them, the master key, lives outside the database,
so a copy of the database alone gives no one a working key. Without a master
key the coach is off and the Profile page says so; nothing else changes.

Make one, 32 random bytes in base64, and keep it in a file only the app can
read::

    python -c "import base64, os; print(base64.b64encode(os.urandom(32)).decode())" > /etc/filmcolab/ai_master.key
    chmod 600 /etc/filmcolab/ai_master.key

With the Docker Compose file in this repository, put the key in ``.env``
beside it as ``AI_KEYS_MASTER_KEY=...`` and run ``docker compose up -d``; the
compose file passes it to the app.

.. list-table::
   :header-rows: 1

   * - Variable
     - What it does
   * - ``AI_KEYS_MASTER_KEY_FILE``
     - Path of the file holding the master key (preferred; mount it as a secret)
   * - ``AI_KEYS_MASTER_KEY``
     - The master key itself, when a file is not possible. The file wins if both are set
   * - ``AI_KEYS_MASTER_KEY_VERSION``
     - Which master key this is, from 1. Raise it when you change the key
   * - ``AI_KEYS_PREVIOUS_MASTER_KEY``
     - The key before the current one, while stored keys move over
   * - ``AI_DEFAULT_MONTHLY_CAP_CENTS``
     - The monthly limit a person starts with, in cents (default 500)
   * - ``AI_CALLS_PER_MINUTE``
     - How many AI calls one person may start in a minute (default 10)

- Back the master key up separately from the database. If it is lost, every
  stored key is unreadable and each person adds theirs again; nothing else is
  lost.
- To change it: set the new key, raise ``AI_KEYS_MASTER_KEY_VERSION`` and put
  the old key in ``AI_KEYS_PREVIOUS_MASTER_KEY``. Each stored key moves to the
  new one the next time it is used. Remove the old key once they have.
- ``APP_BASE_URL`` must be the site's public address: OpenRouter sends people
  back to ``/profile/openrouter`` on it.
- The server needs outbound HTTPS to ``api.anthropic.com``,
  ``api.openai.com``, ``generativelanguage.googleapis.com`` and
  ``openrouter.ai``. No server-wide AI key is read: ``ANTHROPIC_API_KEY`` and
  the like in the environment are ignored.
