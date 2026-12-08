"""add_theme_to_users

Revision ID: b7e3c9a1d4f6
Revises: a2d6f9c4e1b8
Create Date: 2026-12-08 15:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e3c9a1d4f6'
down_revision: Union[str, None] = 'a2d6f9c4e1b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.add_column(sa.Column('theme', sa.String(10), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.drop_column('theme')
