"""add_video_stats

Daily stats for published videos (issue #203), and job_runs so the daily
stats job runs once across workers.

Revision ID: c6d2a9e4f1b7
Revises: b3e8f1a6c2d4
Create Date: 2026-12-09 06:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c6d2a9e4f1b7'
down_revision: Union[str, None] = 'b3e8f1a6c2d4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'video_stats',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('published_video_id', sa.Integer(),
                  sa.ForeignKey('published_videos.id', ondelete='CASCADE'), nullable=False),
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('views', sa.Integer(), nullable=True),
        sa.Column('watch_minutes', sa.Integer(), nullable=True),
        sa.Column('avg_view_seconds', sa.Integer(), nullable=True),
        sa.Column('avg_view_percent', sa.Float(), nullable=True),
        sa.Column('likes', sa.Integer(), nullable=True),
        sa.Column('comments', sa.Integer(), nullable=True),
        sa.Column('subscribers_gained', sa.Integer(), nullable=True),
        sa.Column('impressions', sa.Integer(), nullable=True),
        sa.Column('ctr_percent', sa.Float(), nullable=True),
        sa.Column('source', sa.String(10), nullable=False, server_default='manual'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint('published_video_id', 'day', name='uq_video_stat_day'),
    )
    op.create_index('ix_video_stats_id', 'video_stats', ['id'])
    op.create_index('ix_video_stats_published_video_id', 'video_stats', ['published_video_id'])
    op.create_table(
        'job_runs',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(50), nullable=False),
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('outcome', sa.String(255), nullable=True),
        sa.UniqueConstraint('name', 'day', name='uq_job_run_day'),
    )


def downgrade() -> None:
    op.drop_table('job_runs')
    op.drop_index('ix_video_stats_published_video_id', table_name='video_stats')
    op.drop_index('ix_video_stats_id', table_name='video_stats')
    op.drop_table('video_stats')
