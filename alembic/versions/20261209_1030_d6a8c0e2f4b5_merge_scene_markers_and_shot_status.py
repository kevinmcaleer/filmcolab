"""merge the scene markers / note position chain with shot status

Revision ID: d6a8c0e2f4b5
Revises: b4e6a8c0d2f1, f4c1e8b6a2d9
Create Date: 2026-12-09 10:30:00

Two branches merged on the same day both followed the project stages
migration (e2b7d5a9c3f1). This joins them so `alembic upgrade head` has one
head again. It changes nothing in the database.
"""
from typing import Sequence, Union

revision: str = "d6a8c0e2f4b5"
down_revision: Union[str, Sequence[str], None] = ("b4e6a8c0d2f1", "f4c1e8b6a2d9")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
