"""
Bring the database schema up to date when the container starts.

An empty database gets the full schema from the models and is stamped at the
latest Alembic revision, because the migrations only describe changes made
after the original tables existed. Any other database is upgraded with
`alembic upgrade head`.
"""
import logging
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect
from sqlalchemy.engine import Engine

logger = logging.getLogger(__name__)

ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


def alembic_config() -> Config:
    """Alembic config for this project (the URL comes from settings in env.py)."""
    return Config(str(ALEMBIC_INI))


def is_empty(engine: Engine) -> bool:
    """True when the database has no tables at all."""
    return not inspect(engine).get_table_names()


def prepare_database(engine: Engine, config: Config) -> str:
    """Create or upgrade the schema; returns what was done."""
    if is_empty(engine):
        from app.models import Base
        logger.info("Empty database: creating tables and stamping head")
        Base.metadata.create_all(bind=engine)
        command.stamp(config, "head")
        return "created"

    logger.info("Applying migrations: alembic upgrade head")
    command.upgrade(config, "head")
    return "upgraded"


def main():  # pragma: no cover - container entrypoint
    from app.models import engine
    logging.basicConfig(level=logging.INFO)
    prepare_database(engine, alembic_config())


if __name__ == "__main__":  # pragma: no cover
    main()
