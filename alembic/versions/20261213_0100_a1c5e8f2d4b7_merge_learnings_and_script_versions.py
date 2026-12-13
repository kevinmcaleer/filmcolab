"""merge_learnings_and_script_versions

Joins the two heads left by merging channel learnings (e4a7c1d9b3f6) and
script versions (f8c4d6e0b2a3) on the same day. No schema change.

Revision ID: a1c5e8f2d4b7
Revises: e4a7c1d9b3f6, f8c4d6e0b2a3
Create Date: 2026-12-13 01:00:00.000000

"""
from typing import Sequence, Union


# revision identifiers, used by Alembic.
revision: str = 'a1c5e8f2d4b7'
down_revision: Union[str, Sequence[str], None] = ('e4a7c1d9b3f6', 'f8c4d6e0b2a3')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
