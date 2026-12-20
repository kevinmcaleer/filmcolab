"""add_filmed_at_and_footage_summaries

Footage epic #618. `cards.filmed_at` is when a shot was last marked Filmed,
so silent B-roll can be offered to the shot ticked just after it was
recorded (issue #616). `footage_summaries` holds what the Final Cut panel's
Footage tab found for a project, as numbers only, so the Edit page can show
it on any device (issue #615).

Revision ID: b3e8f2a6c9d4
Revises: a7d3e9c1b5f2
Create Date: 2026-12-20 11:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3e8f2a6c9d4'
down_revision: Union[str, None] = 'a7d3e9c1b5f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('cards', sa.Column('filmed_at', sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        'footage_summaries',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('clip_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('unsorted_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('filmed_seconds', sa.Float(), nullable=False, server_default='0'),
        sa.Column('keeper_seconds', sa.Float(), nullable=False, server_default='0'),
        sa.Column('shots', sa.JSON(), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint('storyboard_id', name='uq_footage_summary_storyboard'),
    )
    op.create_index('ix_footage_summaries_id', 'footage_summaries', ['id'])


def downgrade() -> None:
    op.drop_index('ix_footage_summaries_id', table_name='footage_summaries')
    op.drop_table('footage_summaries')
    op.drop_column('cards', 'filmed_at')
