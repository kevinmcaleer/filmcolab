"""add_cut_is_final

One cut per project can be marked as the final one (issue #438), so the
project knows how long the finished video really was.

Revision ID: f4c8e2a6b9d3
Revises: e3b7d9f1a5c2
Create Date: 2026-12-13 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4c8e2a6b9d3'
down_revision: Union[str, None] = 'e3b7d9f1a5c2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('cuts', sa.Column('is_final', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column('cuts', 'is_final')
