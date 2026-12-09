"""
Tests for the container start-up schema step: empty databases are created
and stamped, existing ones are upgraded.
"""
import pytest
from sqlalchemy import create_engine, inspect, text

from app.services import database_setup


@pytest.fixture
def alembic_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(database_setup.command, "stamp", lambda cfg, rev: calls.append(("stamp", rev)))
    monkeypatch.setattr(database_setup.command, "upgrade", lambda cfg, rev: calls.append(("upgrade", rev)))
    return calls


@pytest.fixture
def engine(tmp_path):
    return create_engine(f"sqlite:///{tmp_path / 'setup.db'}")


def test_empty_database_gets_tables_and_is_stamped(engine, alembic_calls):
    assert database_setup.prepare_database(engine, database_setup.alembic_config()) == "created"
    assert {"users", "storyboards", "cards"} <= set(inspect(engine).get_table_names())
    assert alembic_calls == [("stamp", "head")]


def test_existing_database_is_upgraded(engine, alembic_calls):
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE alembic_version (version_num VARCHAR(32))"))
    assert database_setup.prepare_database(engine, database_setup.alembic_config()) == "upgraded"
    assert alembic_calls == [("upgrade", "head")]


def test_alembic_config_points_at_the_project_ini():
    assert database_setup.alembic_config().config_file_name.endswith("alembic.ini")
    assert database_setup.ALEMBIC_INI.exists()


def test_migrations_have_one_head():
    """Two branches that each add a migration after the same revision leave two heads, and `upgrade head` fails."""
    from alembic.script import ScriptDirectory
    from app.services.database_setup import alembic_config
    heads = ScriptDirectory.from_config(alembic_config()).get_heads()
    assert len(heads) == 1, f"Alembic has several heads: {heads}. Point one migration's down_revision at the other."
