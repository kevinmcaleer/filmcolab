"""add_channel_learnings

A user's own wording of their channel learnings for agents (issue #206).

Revision ID: e4a7c1d9b3f6
Revises: d9e3b5f2a8c1
Create Date: 2026-12-09 08:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e4a7c1d9b3f6'
down_revision: Union[str, None] = 'd9e3b5f2a8c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'channel_learnings',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('text', sa.Text(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint('user_id', name='uq_channel_learnings_user'),
    )


def downgrade() -> None:
    op.drop_table('channel_learnings')
