"""add_user_words_per_minute

A person's own reading speed, for how long their script takes to say
(issue #326). NULL means the usual 150 words a minute.

Revision ID: b6e2d8f4a1c3
Revises: f8c4d6e0b2a3
Create Date: 2026-12-13 01:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b6e2d8f4a1c3'
down_revision: Union[str, None] = 'f8c4d6e0b2a3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('words_per_minute', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'words_per_minute')
