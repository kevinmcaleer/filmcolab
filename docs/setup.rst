Setup Guide
===========

Prerequisites
-------------

- Python 3.11+
- Docker & Docker Compose
- Git

1. Clone the Repository
-----------------------

.. code-block:: bash

   git clone https://github.com/kevinmcaleer/filmcolab.git
   cd filmcolab

2. Install Python Dependencies
-------------------------------

.. code-block:: bash

   pip install -r requirements.txt

Or with uv (faster):

.. code-block:: bash

   uv pip install -r requirements.txt

3. Configure Environment
------------------------

Copy the example environment file and fill in your values:

.. code-block:: bash

   cp .env.example .env
   # Edit .env with your database URL, secret key, etc.

4. Start Services with Docker Compose
--------------------------------------

.. code-block:: bash

   docker-compose up -d

This starts PostgreSQL and (optionally) the app container.

5. Run Database Migrations
--------------------------

.. code-block:: bash

   alembic upgrade head

6. Start the Development Server
---------------------------------

.. code-block:: bash

   uvicorn app.main:app --reload --port 8000

Open http://localhost:8000 in your browser.

7. Running Tests
----------------

.. code-block:: bash

   pytest tests/

For verbose output with coverage:

.. code-block:: bash

   pytest tests/ -v --cov=app --cov-report=term-missing
