"""add_cut_shorts

Shorts on a cut (issue #442): named ranges of the cut's frames.

Revision ID: c3f9a7e1d5b8
Revises: b7e2c4a9d1f6
Create Date: 2026-12-14 00:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c3f9a7e1d5b8'
down_revision: Union[str, None] = 'b7e2c4a9d1f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'cut_shorts',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('cut_id', sa.Integer(), sa.ForeignKey('cuts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('title', sa.String(length=120), nullable=False),
        sa.Column('start_frame', sa.Integer(), nullable=False),
        sa.Column('end_frame', sa.Integer(), nullable=False),
        sa.Column('created_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_cut_shorts_id', 'cut_shorts', ['id'])
    op.create_index('ix_cut_shorts_cut_id', 'cut_shorts', ['cut_id'])


def downgrade() -> None:
    op.drop_index('ix_cut_shorts_cut_id', table_name='cut_shorts')
    op.drop_index('ix_cut_shorts_id', table_name='cut_shorts')
    op.drop_table('cut_shorts')
