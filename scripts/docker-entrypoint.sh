#!/bin/sh
# Create or migrate the database schema, then start the app.
#
# The WebSocket rooms (collaboration and teleprompter) live in process
# memory, so every device on a storyboard must reach the same process.
# Keep UVICORN_WORKERS at 1 until the rooms move to a shared broker.
set -e

python -m app.services.database_setup

exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port "${PORT:-8000}" \
    --workers "${UVICORN_WORKERS:-1}" \
    --proxy-headers \
    --forwarded-allow-ips "*"
