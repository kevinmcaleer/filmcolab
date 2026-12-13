# Setup and Installation Guide

## Prerequisites

- Python 3.11 (the version the Docker image and CI use)
- [uv](https://docs.astral.sh/uv/) for the virtual environment and packages
- PostgreSQL 15 or newer, or SQLite for a quick local try
- Node 20 or newer for the JavaScript tests

Docker alone is enough to run everything: `docker compose -f docker-compose.dev.yml up`
starts the app with its own Postgres 16 (see `docs/deployment.rst`).

## 1. Clone and install

```bash
git clone https://github.com/kevinmcaleer/filmcolab.git
cd filmcolab
uv venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
uv pip install -r requirements.txt
```

`requirements.txt` is the app's own `requirements-app.txt` plus the test and lint tools.

## 2. Configure

```bash
cp .env.example .env
```

Set at least:

```env
DATABASE_URL=postgresql://filmcolab:your_password@your-db-host:5432/filmcolab
JWT_SECRET_KEY=a-long-random-value
```

The app won't start without either. For a quick try, `DATABASE_URL=sqlite:///./filmcolab.db` works.
Generate keys with `python -c "import secrets; print(secrets.token_urlsafe(48))"`.

## 3. Create the database (Postgres)

```sql
CREATE DATABASE filmcolab;
CREATE USER filmcolab WITH PASSWORD 'your_password';
GRANT ALL PRIVILEGES ON DATABASE filmcolab TO filmcolab;
```

Then bring the schema up to date. On an empty database this creates every table and stamps
the latest Alembic revision; on an existing one it runs `alembic upgrade head`:

```bash
python -m app.services.database_setup
```

## 4. Run

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Visit http://localhost:8000, and the API docs at http://localhost:8000/docs.
Keep to one worker: the collaboration and teleprompter rooms live in process memory.

## Testing

```bash
pytest          # Python tests, coverage and lint (fails under 80% coverage)
npm install
npm test        # JavaScript tests in tests/js/
```

`npm run a11y`, `npm run visual` and `npm run speed` need a running app; see
`docs/accessibility.rst`, `docs/design_system.rst` and `docs/architecture.rst`.

## Troubleshooting

- **"DATABASE_URL is not set"**: add it to `.env`.
- **Database connection errors**: check the host, port and password in `DATABASE_URL`, and that the database exists.
- **Two Alembic heads**: a branch added a migration after main moved on. Point its `down_revision` at the current head (`alembic heads`).
