"""add_project_cover_card

The shot drawn as a project's cover on its tile (issue #479). A plain card
id with no constraint: storyboards and cards would otherwise point at each
other, and a shot that has gone is simply treated as no choice.

Revision ID: a9c2e5f7b3d1
Revises: f1d4b8e2c6a9
Create Date: 2026-12-13 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a9c2e5f7b3d1'
down_revision: Union[str, None] = 'f1d4b8e2c6a9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('cover_card_id', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'cover_card_id')
