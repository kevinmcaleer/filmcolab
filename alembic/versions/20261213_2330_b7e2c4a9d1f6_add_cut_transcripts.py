"""add_cut_transcripts

A cut's timed transcript (issue #440): words with start and end times, made
in the background from the cut's audio.

Revision ID: b7e2c4a9d1f6
Revises: f4c8a1d6e3b9
Create Date: 2026-12-13 23:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e2c4a9d1f6'
down_revision: Union[str, None] = 'f4c8a1d6e3b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'cut_transcripts',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('cut_id', sa.Integer(), sa.ForeignKey('cuts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='queued'),
        sa.Column('progress', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('engine', sa.String(length=40), nullable=True),
        sa.Column('language', sa.String(length=10), nullable=True),
        sa.Column('words', sa.JSON(), nullable=True),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_cut_transcripts_id', 'cut_transcripts', ['id'])
    op.create_index('ix_cut_transcripts_cut_id', 'cut_transcripts', ['cut_id'], unique=True)


def downgrade() -> None:
    op.drop_index('ix_cut_transcripts_cut_id', table_name='cut_transcripts')
    op.drop_index('ix_cut_transcripts_id', table_name='cut_transcripts')
    op.drop_table('cut_transcripts')
