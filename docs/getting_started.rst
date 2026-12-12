Getting Started
===============

Prerequisites
-------------

- Python 3.11+
- PostgreSQL 15+
- uv (Python package manager)

Installation
------------

1. Clone the repository::

    git clone <repository-url>
    cd filmcolab

2. Create a virtual environment and install dependencies using uv::

    uv venv
    source .venv/bin/activate
    uv pip install -r requirements.txt

3. Configure environment variables by creating a ``.env`` file::

    SECRET_KEY=your-secret-key
    DATABASE_URL=postgresql://markdownfilm_user:password@192.168.2.3:5433/markdownfilm
    DEBUG=True

4. Run database migrations::

    alembic upgrade head

5. Start the development server::

    uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

6. Open your browser to ``http://localhost:8000``

Configuration
-------------

All configuration is loaded from environment variables. Key settings include:

.. list-table::
   :header-rows: 1
   :widths: 30 50 20

   * - Variable
     - Description
     - Default
   * - ``SECRET_KEY``
     - JWT signing key
     - (required)
   * - ``DATABASE_URL``
     - PostgreSQL connection string
     - ``postgresql://...@192.168.2.3:5433/markdownfilm``
   * - ``DEBUG``
     - Enable debug mode
     - ``False``
   * - ``APP_NAME``
     - Application display name
     - ``MarkdownFilm``
   * - ``MAIL_SERVER``
     - SMTP server for email verification
     - ``smtp.office365.com``
   * - ``MAIL_PORT``
     - SMTP port
     - ``587``
   * - ``APP_BASE_URL``
     - Base URL for email verification links
     - (required for email)

See ``config/settings.py`` for the full list of configuration options.

Running Tests
-------------

Run the test suite with pytest::

    pytest

Each test has 60 seconds (``--timeout=60`` in ``pytest.ini``, from
pytest-timeout). A test that hangs, for example one waiting on a WebSocket
message that never comes, fails with its name instead of stalling the run.
The ``client`` fixture runs all of a test's requests and sockets on one event
loop, as a uvicorn worker does, so a broadcast from one socket reaches another.

Run with coverage report::

    pytest --cov=app --cov-report=html

Run the JavaScript unit tests (``tests/js/``, Node 20 or newer)::

    npm install
    npm test
