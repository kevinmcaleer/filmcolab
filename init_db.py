"""
Create every table in an empty database from the models, for CI and quick
local tries on SQLite. A real database goes through Alembic instead
(app/services/database_setup.py, run by the container on start).
"""
import logging

from app.models import Base, engine

logger = logging.getLogger(__name__)


def init_database():
    """Create all database tables."""
    logger.info("Creating database tables")
    Base.metadata.create_all(bind=engine)
    logger.info("Database tables created")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    init_database()
