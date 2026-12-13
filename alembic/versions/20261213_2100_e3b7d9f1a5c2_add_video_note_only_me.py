"""add_video_note_only_me

A note on a cut can be for its author only (issue #433): other members,
guest reviewers and review links never get it.

Revision ID: e3b7d9f1a5c2
Revises: d7a1c3e5b8f2
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e3b7d9f1a5c2'
down_revision: Union[str, None] = 'd7a1c3e5b8f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('video_notes', sa.Column('only_me', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column('video_notes', 'only_me')
