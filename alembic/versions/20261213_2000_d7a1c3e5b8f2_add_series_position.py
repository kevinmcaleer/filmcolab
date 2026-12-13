"""add_series_position

A project's place among the projects of its folder: the episode order of a
series (issue #482). NULL until first ordered; those come last.

Revision ID: d7a1c3e5b8f2
Revises: c5e8a2d4f6b9
Create Date: 2026-12-13 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd7a1c3e5b8f2'
down_revision: Union[str, None] = 'c5e8a2d4f6b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('series_position', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'series_position')
