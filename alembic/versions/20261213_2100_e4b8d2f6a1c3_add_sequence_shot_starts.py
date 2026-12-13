"""add_sequence_shot_starts

Where shots start in a real Final Cut edit, per Final Cut project, so the
edit companion follows the cut rather than planned lengths (issue #390).

Revision ID: e4b8d2f6a1c3
Revises: d7a1c3e5b8f2
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e4b8d2f6a1c3'
down_revision: Union[str, None] = 'd7a1c3e5b8f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'sequence_shot_starts',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('sequence_name', sa.String(255), nullable=False),
        sa.Column('card_id', sa.Integer(), sa.ForeignKey('cards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('start_seconds', sa.Float(), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint('storyboard_id', 'sequence_name', 'card_id', name='uq_sequence_shot_start'),
    )
    op.create_index('ix_sequence_shot_starts_id', 'sequence_shot_starts', ['id'])
    op.create_index('ix_sequence_shot_starts_storyboard_id', 'sequence_shot_starts', ['storyboard_id'])
    op.create_index('ix_sequence_shot_starts_card_id', 'sequence_shot_starts', ['card_id'])


def downgrade() -> None:
    op.drop_index('ix_sequence_shot_starts_card_id', table_name='sequence_shot_starts')
    op.drop_index('ix_sequence_shot_starts_storyboard_id', table_name='sequence_shot_starts')
    op.drop_index('ix_sequence_shot_starts_id', table_name='sequence_shot_starts')
    op.drop_table('sequence_shot_starts')
