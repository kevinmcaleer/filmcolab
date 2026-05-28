Deployment
==========

MarkdownFilm runs in a Docker container with the codebase mounted as a volume
for easy updates without rebuilding.

Docker Deployment
-----------------

The application is containerized for deployment. The codebase is mounted as a
volume so code updates do not require rebuilding the container.

1. Build the Docker image::

    docker build -t markdownfilm .

2. Run the container with the codebase mounted::

    docker run -d \
        --name markdownfilm \
        -p 8000:8000 \
        -v $(pwd):/app \
        --env-file .env \
        markdownfilm

Environment Variables
---------------------

Configure the following environment variables for production:

.. list-table::
   :header-rows: 1
   :widths: 30 70

   * - Variable
     - Description
   * - ``SECRET_KEY``
     - Strong random key for JWT signing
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
     - Public URL of the application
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

Production Checklist
--------------------

- Set a strong ``SECRET_KEY`` (at least 32 characters)
- Set ``DEBUG=False``
- Configure CORS ``ALLOWED_ORIGINS`` for your domain
- Set up SMTP credentials for email verification
- Configure Stripe keys for payment processing
- Ensure PostgreSQL is accessible and migrations are applied
- Set up TLS/SSL termination (via reverse proxy)
- Configure log aggregation for the ``python-json-logger`` output

See ``deployment_tasks`` for the latest deployment steps and requirements.
