"""add_video_attributes_to_storyboards

Format, series, tags, target length, hook style and target publish date on a
project, so videos can be grouped and compared (issue #196).

Revision ID: c5f1a8d2e7b3
Revises: b7e3c9a1d4f6
Create Date: 2026-12-08 23:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c5f1a8d2e7b3'
down_revision: Union[str, None] = 'b7e3c9a1d4f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('storyboards') as batch:
        batch.add_column(sa.Column('video_format', sa.String(20), nullable=True))
        batch.add_column(sa.Column('series', sa.String(120), nullable=True))
        batch.add_column(sa.Column('tags', sa.JSON(), nullable=True))
        batch.add_column(sa.Column('target_seconds', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('hook_style', sa.String(120), nullable=True))
        batch.add_column(sa.Column('target_publish_date', sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('storyboards') as batch:
        batch.drop_column('target_publish_date')
        batch.drop_column('hook_style')
        batch.drop_column('target_seconds')
        batch.drop_column('tags')
        batch.drop_column('series')
        batch.drop_column('video_format')
