"""add_published_videos_table

The YouTube videos a project became (issue #201).

Revision ID: d8a3c6e1f4b2
Revises: d8a2f4c6b1e9
Create Date: 2026-12-09 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd8a3c6e1f4b2'
down_revision: Union[str, None] = 'd8a2f4c6b1e9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'published_videos',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('platform', sa.String(20), nullable=False, server_default='youtube'),
        sa.Column('video_id', sa.String(32), nullable=False),
        sa.Column('kind', sa.String(10), nullable=False, server_default='main'),
        sa.Column('is_main', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('title', sa.String(255), nullable=True),
        sa.Column('thumbnail_url', sa.String(500), nullable=True),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('duration_seconds', sa.Integer(), nullable=True),
        sa.Column('linked_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint('storyboard_id', 'platform', 'video_id', name='uq_published_video'),
    )
    op.create_index('ix_published_videos_id', 'published_videos', ['id'])
    op.create_index('ix_published_videos_storyboard_id', 'published_videos', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_published_videos_storyboard_id', table_name='published_videos')
    op.drop_index('ix_published_videos_id', table_name='published_videos')
    op.drop_table('published_videos')
