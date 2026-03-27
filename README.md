# MarkdownFilm

A collaborative web-based storyboarding tool for filmmakers.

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

2. Create and activate virtual environment:
```bash
python3 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
```

3. Install dependencies:
```bash
pip install -r requirements.txt
```

4. Configure environment variables:
```bash
cp .env.example .env
# Edit .env with your configuration
```

5. Run the application:
```bash
python -m app.main
```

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

```bash
# Format code
black .

# Lint code
flake8 app tests

# Type checking
mypy app
```

## Account Tiers

- **Free**: 1 storyboard, 100 cards
- **Premium**: Multiple storyboards, 1000 cards per storyboard
- **Pro**: Unlimited storyboards and cards, advanced features

## Contributing

See the [GitHub Project](https://github.com/users/kevinmcaleer/projects/20) for current development tasks.

## License

TBD
