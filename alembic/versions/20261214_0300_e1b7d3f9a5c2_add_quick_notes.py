"""add_quick_notes

Quick notes (issue #456): lines jotted while building or filming, for the
Build log or the Script notes, placed in the script or ticked off.

Revision ID: e1b7d3f9a5c2
Revises: d8a4c2e6b9f3
Create Date: 2026-12-14 03:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e1b7d3f9a5c2'
down_revision: Union[str, None] = 'd8a4c2e6b9f3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'quick_notes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('text', sa.Text(), nullable=False),
        sa.Column('target', sa.String(length=20), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='open'),
        sa.Column('placed_as', sa.String(length=10), nullable=True),
        sa.Column('placed_at', sa.String(length=300), nullable=True),
        sa.Column('client_key', sa.String(length=64), nullable=True),
        sa.Column('written_by', sa.String(length=120), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('closed_by', sa.String(length=120), nullable=True),
        sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint('storyboard_id', 'client_key', name='uq_quick_notes_client_key'),
    )
    op.create_index('ix_quick_notes_id', 'quick_notes', ['id'])
    op.create_index('ix_quick_notes_storyboard_id', 'quick_notes', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_quick_notes_storyboard_id', table_name='quick_notes')
    op.drop_index('ix_quick_notes_id', table_name='quick_notes')
    op.drop_table('quick_notes')
