"""add_notes_to_storyboards

Revision ID: a3f8c9d12e45
Revises: 1b99f2c88c67
Create Date: 2026-03-29 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3f8c9d12e45'
down_revision: Union[str, None] = '1b99f2c88c67'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('notes', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'notes')
