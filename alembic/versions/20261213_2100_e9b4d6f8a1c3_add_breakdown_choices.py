"""add_breakdown_choices

What the owner decided about the things the script breakdown found: the ones
dismissed, renamed and moved to another group (issue #359). NULL until the
first decision.

Revision ID: e9b4d6f8a1c3
Revises: a6d1f3b8c5e2
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e9b4d6f8a1c3'
down_revision: Union[str, None] = 'a6d1f3b8c5e2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('breakdown_choices', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'breakdown_choices')
