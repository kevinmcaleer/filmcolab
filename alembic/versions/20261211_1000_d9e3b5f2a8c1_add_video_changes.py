"""add_video_changes

Title and thumbnail changes of published videos (issue #207), and a hash of
the thumbnail image so a new thumbnail can be noticed.

Revision ID: d9e3b5f2a8c1
Revises: e7b3c5d9a1f2
Create Date: 2026-12-11 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd9e3b5f2a8c1'
down_revision: Union[str, None] = 'e7b3c5d9a1f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'video_changes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('published_video_id', sa.Integer(),
                  sa.ForeignKey('published_videos.id', ondelete='CASCADE'), nullable=False),
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('field', sa.String(20), nullable=False),
        sa.Column('before', sa.Text(), nullable=True),
        sa.Column('after', sa.Text(), nullable=True),
        sa.Column('source', sa.String(10), nullable=False, server_default='manual'),
        sa.Column('note', sa.String(500), nullable=True),
        sa.Column('created_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_video_changes_id', 'video_changes', ['id'])
    op.create_index('ix_video_changes_published_video_id', 'video_changes', ['published_video_id'])
    with op.batch_alter_table('published_videos') as batch:
        batch.add_column(sa.Column('thumbnail_hash', sa.String(64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('published_videos') as batch:
        batch.drop_column('thumbnail_hash')
    op.drop_index('ix_video_changes_published_video_id', table_name='video_changes')
    op.drop_index('ix_video_changes_id', table_name='video_changes')
    op.drop_table('video_changes')
