"""add_archived_at_to_storyboards

Revision ID: d5a1e7c3b9f2
Revises: b7e2d4f81c93
Create Date: 2026-10-24 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd5a1e7c3b9f2'
down_revision: Union[str, None] = 'b7e2d4f81c93'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('archived_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'archived_at')
