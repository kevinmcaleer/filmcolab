# FilmColab

A collaborative storyboarding, scripting and teleprompter tool for filmmakers and YouTubers, with export to Final Cut Pro.

## Features

- **Collaborative Storyboarding**: Multiple users can work on the same storyboard simultaneously
- **Card-based System**: Organize your film with cards representing scenes and shots
- **Markdown Support**: Write scripts in markdown with md2script integration
- **Placeholder Images**: Auto-generate grey outline placeholder images (Final Cut Pro style)
- **Export Options**: Export to Final Cut Pro XML format
- **Automatic Lists**: Generate shot lists, call sheets, and props lists from your storyboard
- **Account Tiers**: Free, Premium, and Pro accounts with different limits

## Project Structure

```
filmcolab/
├── app/
│   ├── api/           # API endpoints
│   ├── models/        # SQLAlchemy models
│   ├── services/      # Business logic
│   ├── static/        # Static files (CSS, JS, images)
│   ├── templates/     # Jinja2 templates
│   └── main.py        # Application entry point
├── config/            # Configuration files
├── design/            # Design documentation
│   ├── epic.md        # Project requirements
│   ├── database.dbml  # Database schema
│   └── migrations/    # Migration documentation
├── tests/             # Test files
└── requirements.txt   # Python dependencies
```

## Setup

1. Clone the repository:
```bash
git clone https://github.com/kevinmcaleer/filmcolab.git
cd filmcolab
```

2. Create a virtual environment and install the dependencies with [uv](https://docs.astral.sh/uv/) (Python 3.11):
```bash
uv venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
uv pip install -r requirements.txt
```

3. Configure environment variables:
```bash
cp .env.example .env
# Set DATABASE_URL and JWT_SECRET_KEY in .env
```

4. Bring the database up to date and run the application:
```bash
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Or run everything, Postgres included, in Docker: `docker compose -f docker-compose.dev.yml up`
(see `docs/deployment.rst`).

Visit http://localhost:8000

## Development

### Database Migrations

```bash
# Create a new migration
alembic revision --autogenerate -m "description"

# Apply migrations
alembic upgrade head

# Rollback migration
alembic downgrade -1
```

### Testing

```bash
# Run all tests
pytest

# Run with coverage
pytest --cov=app --cov-report=html
```

### Code Quality

`tests/test_lint.py` runs ruff with the rules in `ruff.toml`; on its own:

```bash
ruff check app tests scripts
```

### Documentation

How features work is in `design/epic.md` and the Sphinx docs in `docs/`
(`make -C docs html`). Contributor rules, for people and AI assistants alike,
are in `claude.md`.

## Account Tiers

- **Free**: 1 storyboard, 100 cards
- **Premium**: Multiple storyboards, 1000 cards per storyboard
- **Pro**: Unlimited storyboards and cards, advanced features

## Contributing

See the [GitHub Project](https://github.com/users/kevinmcaleer/projects/20) for current development tasks.

## License

TBD
