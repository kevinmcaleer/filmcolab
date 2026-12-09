"""add_video_notes

Notes on a cut at a frame or over a range of frames (issue #239).

Revision ID: f2c6d8e0b4a5
Revises: e1b5c7d9a3f2
Create Date: 2026-12-09 03:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f2c6d8e0b4a5'
down_revision: Union[str, None] = 'e1b5c7d9a3f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

note_type = sa.Enum('BLUR', 'CUT', 'AUDIO', 'COLOUR', 'TEXT', 'GENERAL', name='videonotetype')


def upgrade() -> None:
    op.create_table(
        'video_notes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('cut_id', sa.Integer(), sa.ForeignKey('cuts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('start_frame', sa.Integer(), nullable=False),
        sa.Column('end_frame', sa.Integer(), nullable=True),
        sa.Column('note_type', note_type, nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('guest_reviewer_id', sa.Integer(), sa.ForeignKey('guest_reviewers.id', ondelete='SET NULL'), nullable=True),
        sa.Column('author_name', sa.String(100), nullable=False),
        sa.Column('author_email', sa.String(255), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_video_notes_id', 'video_notes', ['id'])
    op.create_index('ix_video_notes_cut_id', 'video_notes', ['cut_id'])
    op.create_index('ix_video_notes_guest_reviewer_id', 'video_notes', ['guest_reviewer_id'])


def downgrade() -> None:
    op.drop_table('video_notes')
    note_type.drop(op.get_bind(), checkfirst=True)
