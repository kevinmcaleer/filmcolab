# Setup and Installation Guide

## Prerequisites

- Python 3.10 or higher
- PostgreSQL 15 or higher
- pip and virtualenv

## Initial Setup

### 1. Clone the Repository

```bash
git clone https://github.com/kevinmcaleer/filmcolab.git
cd filmcolab
```

### 2. Create Virtual Environment

```bash
python3 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
```

### 3. Install Dependencies

```bash
pip install --upgrade pip
pip install -r requirements.txt
```

### 4. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` and update the following:

```env
# Database - Update with your PostgreSQL credentials
DATABASE_URL=postgresql://username:password@192.168.2.1:5433/markdownfilm

# Security - Generate new secret keys for production
SECRET_KEY=your-secret-key-here
JWT_SECRET_KEY=your-jwt-secret-key-here

# Stripe - Add your Stripe keys
STRIPE_SECRET_KEY=sk_test_your_key
STRIPE_PUBLISHABLE_KEY=pk_test_your_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret
```

### 5. Setup Database

Create the database on PostgreSQL:

```sql
CREATE DATABASE markdownfilm;
CREATE USER markdownfilm_user WITH PASSWORD 'your_password';
GRANT ALL PRIVILEGES ON DATABASE markdownfilm TO markdownfilm_user;
```

### 6. Run Database Migrations

```bash
# Create initial migration (only needed once)
alembic revision --autogenerate -m "Initial schema"

# Apply migrations
alembic upgrade head
```

### 7. Create Directories

```bash
mkdir -p logs uploads
```

## Running the Application

### Development Mode

```bash
python -m app.main
```

Or with uvicorn directly:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Visit: http://localhost:8000

### Production Mode

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4
```

## Testing

### Run All Tests

```bash
pytest
```

### Run with Coverage

```bash
pytest --cov=app --cov-report=html
```

View coverage report: `htmlcov/index.html`

### Run JavaScript Tests

The browser scripts in `app/static/js/` have unit tests in `tests/js/`, run with
Node's built-in test runner and `jsdom` (Node 20 or newer, no build step):

```bash
npm install
npm test
```

## Development Tools

### Format Code

```bash
black app tests
```

### Lint Code

```bash
flake8 app tests
```

### Type Checking

```bash
mypy app
```

## Next Steps

After setup is complete:

1. Create test user accounts
2. Test API endpoints at http://localhost:8000/docs
3. Begin Phase 2 implementation

## Troubleshooting

### Database Connection Issues

- Verify PostgreSQL is running on 192.168.2.1:5433
- Check database credentials in `.env`
- Ensure database `markdownfilm` exists

### Import Errors

- Ensure virtual environment is activated
- Reinstall dependencies: `pip install -r requirements.txt`

### Alembic Errors

- Check that all models are imported in `alembic/env.py`
- Verify `DATABASE_URL` is set correctly
- Clear `alembic/versions/` and recreate migrations if needed

## Support

For issues and questions, see the [GitHub Project](https://github.com/users/kevinmcaleer/projects/20).
