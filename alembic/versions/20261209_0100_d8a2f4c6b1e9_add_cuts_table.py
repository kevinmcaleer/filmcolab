"""add_cuts_table

Review cuts: videos uploaded to a project for client review (issue #236).

Revision ID: d8a2f4c6b1e9
Revises: b7e3c9a1d4f6
Create Date: 2026-12-09 01:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd8a2f4c6b1e9'
down_revision: Union[str, None] = 'b7e3c9a1d4f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

cut_status = sa.Enum('UPLOADING', 'PROCESSING', 'READY', 'FAILED', name='cutstatus')


def upgrade() -> None:
    op.create_table(
        'cuts',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('uploaded_by', sa.Integer(), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('title', sa.String(255), nullable=False),
        sa.Column('original_filename', sa.String(255), nullable=False),
        sa.Column('content_type', sa.String(100), nullable=False, server_default=''),
        sa.Column('status', cut_status, nullable=False),
        sa.Column('progress', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('size_bytes', sa.BigInteger(), nullable=False),
        sa.Column('received_bytes', sa.BigInteger(), nullable=False, server_default='0'),
        sa.Column('fps_num', sa.Integer(), nullable=True),
        sa.Column('fps_den', sa.Integer(), nullable=True),
        sa.Column('frame_count', sa.Integer(), nullable=True),
        sa.Column('duration_seconds', sa.Float(), nullable=True),
        sa.Column('start_timecode', sa.String(16), nullable=True),
        sa.Column('width', sa.Integer(), nullable=True),
        sa.Column('height', sa.Integer(), nullable=True),
        sa.Column('source_key', sa.String(255), nullable=True),
        sa.Column('proxy_key', sa.String(255), nullable=True),
        sa.Column('poster_key', sa.String(255), nullable=True),
        sa.Column('filmstrip_key', sa.String(255), nullable=True),
        sa.Column('filmstrip_frames', sa.Integer(), nullable=True),
        sa.Column('filmstrip_interval', sa.Float(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_cuts_id', 'cuts', ['id'])
    op.create_index('ix_cuts_storyboard_id', 'cuts', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_cuts_storyboard_id', table_name='cuts')
    op.drop_index('ix_cuts_id', table_name='cuts')
    op.drop_table('cuts')
    cut_status.drop(op.get_bind(), checkfirst=True)
