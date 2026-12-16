# Deployment tasks

Steps and requirements for running MarkdownFilm with `docker-compose.yml`
(the `app` container plus a `cloudflared` tunnel).

## Every deployment

1. Pull the latest code and rebuild: `docker compose up -d --build`.
2. Migrations run automatically: `scripts/docker-entrypoint.sh` runs
   `python -m app.services.database_setup` before uvicorn starts. An empty
   database gets every table from the models and is stamped at the latest
   revision; any other database gets `alembic upgrade head`. A database that
   has tables but has never been stamped needs a one-off
   `alembic stamp <revision it matches>` first. If a migration fails the
   container exits and restarts, so check `docker compose logs app`.
3. `cloudflared` waits until the app's healthcheck (`GET /api/health`)
   passes before it starts routing traffic.

## Required settings

- `DATABASE_URL` and `JWT_SECRET_KEY` must be set (compose refuses to start
  without them).
- `ALLOWED_ORIGINS` and `APP_BASE_URL` must include the public hostname the
  tunnel serves, or browsers will reject API calls and the teleprompter
  pairing link will point at the wrong host. `APP_BASE_URL` defaults to
  `https://www.filmcolab.net` (the bare domain does not resolve without a
  Cloudflare redirect) and `ALLOWED_ORIGINS` to both hosts; values in the
  server `.env` override them, so update an older `.env` that still says
  `https://filmcolab.net`.
- `UVICORN_WORKERS` must stay at `1` (the default). The collaboration and
  teleprompter WebSocket rooms are held in process memory; with more than
  one worker, a laptop and a phone on the same storyboard can land on
  different processes and never see each other's controls (issue #86).
  Scaling past one worker needs the rooms moved to a shared broker such as
  Redis pub/sub first.

## Cloudflare tunnel

- The tunnel proxies WebSockets by default; leave "Disable WebSockets" off
  in the Cloudflare dashboard.
- uvicorn trusts `X-Forwarded-*` headers from any address because the app
  container publishes no ports and is only reachable from `cloudflared` on
  the compose network. Do not add a `ports:` mapping without narrowing
  `--forwarded-allow-ips` in the entrypoint.

## MCP server (issue #80)

- The `api_tokens` migration (`f3b8d1a6c2e9`) runs with the normal
  `alembic upgrade head` on start.
- `/mcp` is served by the app itself, so the tunnel needs no new route. It
  answers JSON (no long-lived streams) and refuses requests without a bearer
  token.
- `mcp` is a new Python dependency in `requirements.txt`; rebuild the image.

## Pinned comments

- The `a2d6f9c4e1b8` migration adds pin, reply and resolve columns to
  `comments`; it runs with the normal `alembic upgrade head` on start.
  Existing comments become whole-storyboard comments. No new dependencies.

## Sharing (epic #132)

- Two migrations run with the normal `alembic upgrade head` on start:
  `b7e2c9d4a1f6` (after `d8a3c6e1f4b2`) turns any collaborator row with role `OWNER` into `EDITOR`,
  drops duplicate and self collaborator rows and adds a unique
  `(storyboard_id, user_id)` constraint; `c8f3d0e5b2a7` creates
  `storyboard_invitations`.
- Invite links use `APP_BASE_URL` (like the teleprompter pairing link), so it
  must be the public host.
- Invitation emails go out only when `MAIL_USERNAME` and `MAIL_PASSWORD` are
  set; without them the owner copies the link from the share dialog.
- Optional: `INVITATION_EXPIRE_DAYS` (default `14`).

## Updating on its own (GHCR image + Watchtower)

- `.github/workflows/image.yml` publishes `ghcr.io/kevinmcaleer/filmcolab:main`
  (and `:main-<commit>`) after every push to `main` whose CI passes.
  `docker-compose.yml` now runs that image instead of building on the server.
- Once on the server: add `COMPOSE_PROFILES=autoupdate` to `.env` (the repo
  and its image are public, so no registry login), then
  `docker compose pull && docker compose up -d`. Watchtower checks every
  5 minutes and restarts only the app container. Details in
  `docs/deployment.rst`, "Updating on its own".
- `/api/health` now returns `{"status": "healthy", "version": "main-<commit>"}`.
- No new Python dependencies and no migrations.

## Review cuts (epic #252, #236)

- The image now installs `ffmpeg`; rebuild or pull it. `boto3` is a new Python
  dependency (only used with `MEDIA_STORAGE=s3`).
- Migration `d8a2f4c6b1e9` (after `c5f1a8d2e7b3`) adds the `cuts` table; it runs on start.
- Cuts are kept on the `uploads_data` volume under `cuts/` by default. Large
  cuts need disk space: each keeps its source file and a proxy.
- Through a Cloudflare tunnel on a Free, Pro or Business plan, serving lots of
  video is against Cloudflare's CDN terms. For real client reviews set
  `MEDIA_STORAGE=s3` with an R2 (or other S3) bucket, so playback comes from
  presigned bucket URLs and not through the tunnel. See `docs/deployment.rst`.
- New settings, all optional: `CUT_MAX_SIZE`, `CUT_CHUNK_SIZE`, `CUT_WORK_DIR`,
  `FFMPEG_PATH`, `FFPROBE_PATH`, `MEDIA_URL_HOURS`, `MEDIA_STORAGE`,
  `MEDIA_S3_BUCKET`, `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`,
  `MEDIA_S3_ACCESS_KEY`, `MEDIA_S3_SECRET_KEY`.
- Migration `e1b5c7d9a3f2` adds `review_links` and `guest_reviewers` (#237).
  Review emails need the existing `MAIL_*` settings; without them the dialog
  only offers Copy. Set `APP_BASE_URL` to the public address, because links
  are built from it.
- Migration `f2c6d8e0b4a5` adds `video_notes` (#239). No new settings.

## Published videos (#201)

- The `d8a3c6e1f4b2` migration (after `f2c6d8e0b4a5`) adds the `published_videos` table; it runs with
  the normal `alembic upgrade head` on start. No new Python dependencies.
- Optional: set `YOUTUBE_API_KEY` (a YouTube Data API v3 key from Google
  Cloud, no OAuth) in `.env` so linked videos get their publish date and
  length. Without it, titles and thumbnails come from oEmbed. The server needs
  outbound HTTPS to www.youtube.com (and www.googleapis.com with a key).
- Migration `a3d5f7b9c2e4` adds `cut_scene_markers` (#250, scene chapters on a
  cut). No new settings.
- Migration `b4e6a8c0d2f1` adds `pos_x` and `pos_y` to `video_notes` (notes on
  the picture). No new settings.
- Migration `c5f7b9d1e3a2` adds replies, status and client confirmation to
  `video_notes` (#243). Live notes use new WebSocket paths `/ws/cuts/{id}/notes`
  and `/ws/review/{token}/notes`: if a proxy only forwards `/ws/storyboard`,
  forward all of `/ws/`.
- Slides (epic #451): migration `e2b7d4f9a6c1` adds `slide_decks` and
  `slide_deck_versions` (#445). The Keynote download (#448) adds the Python
  dependency `pykeynote==0.5.0` (with `keynote-parser`, `protobuf`,
  `python-snappy`); the image picks it up from `requirements.txt`. No new
  settings, no outbound network.
- AI coach (epic #636): migration `d4a8c6e2f1b7` adds `ai_provider_keys`,
  `ai_settings` and `ai_usage`, `category` and `written_model` on
  `script_findings`, and `written_model` and `advisory` on `impact_scores`.
  New Python dependencies `anthropic==1.17.0` and `cryptography>=42` (already
  present through python-jose). **Set a master key before the coach can be
  used**: `AI_KEYS_MASTER_KEY_FILE` (or `AI_KEYS_MASTER_KEY`), 32 random bytes
  in base64, kept outside the database and backed up apart from it; see "The
  AI coach's master key" in docs/deployment.rst. Without it the coach is off
  and says so. `APP_BASE_URL` must be the public address (OpenRouter returns
  to `/profile/openrouter`). Outbound HTTPS to api.anthropic.com,
  api.openai.com, generativelanguage.googleapis.com and openrouter.ai.
- AI coach replies in comment threads (epic #636): migration `f1c5a8e3b7d2`
  adds `ai_model` and `suggestion` to `comments`. No new settings or
  dependencies.
