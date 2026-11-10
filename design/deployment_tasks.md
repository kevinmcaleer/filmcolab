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
  `b7e2c9d4a1f6` turns any collaborator row with role `OWNER` into `EDITOR`,
  drops duplicate and self collaborator rows and adds a unique
  `(storyboard_id, user_id)` constraint; `c8f3d0e5b2a7` creates
  `storyboard_invitations`.
- Invite links use `APP_BASE_URL` (like the teleprompter pairing link), so it
  must be the public host.
- Invitation emails go out only when `MAIL_USERNAME` and `MAIL_PASSWORD` are
  set; without them the owner copies the link from the share dialog.
- Optional: `INVITATION_EXPIRE_DAYS` (default `14`).
