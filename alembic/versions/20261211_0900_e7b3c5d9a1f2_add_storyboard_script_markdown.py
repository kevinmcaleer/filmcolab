"""add_storyboard_script_markdown

The script as typed in the editor, kept verbatim (epic #303, issue #295).
NULL for projects not saved since this change: their script is built from
the cards until the next save.

Revision ID: e7b3c5d9a1f2
Revises: c6d2a9e4f1b7
Create Date: 2026-12-11 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e7b3c5d9a1f2'
down_revision: Union[str, None] = 'c6d2a9e4f1b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('script_markdown', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'script_markdown')
