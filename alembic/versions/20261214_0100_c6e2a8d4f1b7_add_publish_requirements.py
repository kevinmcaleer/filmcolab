"""add_publish_requirements

Required mentions (issue #458): a sponsor's or client's product name or
link that must appear in the description, blog post and social posts.

Revision ID: c6e2a8d4f1b7
Revises: b4d8f1a3c6e9
Create Date: 2026-12-14 01:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c6e2a8d4f1b7'
down_revision: Union[str, None] = 'b4d8f1a3c6e9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'publish_requirements',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('mention', sa.String(length=300), nullable=False),
        sa.Column('places', sa.JSON(), nullable=False),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('added_by', sa.String(length=120), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_publish_requirements_id', 'publish_requirements', ['id'])
    op.create_index('ix_publish_requirements_storyboard_id', 'publish_requirements', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_publish_requirements_storyboard_id', table_name='publish_requirements')
    op.drop_index('ix_publish_requirements_id', table_name='publish_requirements')
    op.drop_table('publish_requirements')
