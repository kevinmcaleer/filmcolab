"""add_storyboard_chapter_edits

YouTube chapters from the final cut (issue #439) can rename or leave out a
scene without changing the script: one JSON object per project, keyed by the
scene's card id.

Revision ID: a6d1f3b8c5e2
Revises: f4c8e2a6b9d3
Create Date: 2026-12-13 23:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a6d1f3b8c5e2'
down_revision: Union[str, None] = 'f4c8e2a6b9d3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('chapter_edits', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'chapter_edits')
