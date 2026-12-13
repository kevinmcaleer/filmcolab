"""add_build_stage

The optional Build stage (issue #460): a project's choice to have it, and
what the build needs for the video against what would be nice to have.

Revision ID: f3c9a1e7b5d8
Revises: e1b7d3f9a5c2
Create Date: 2026-12-14 04:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f3c9a1e7b5d8'
down_revision: Union[str, None] = 'e1b7d3f9a5c2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('build_stage', sa.Boolean(), nullable=True))
    op.create_table(
        'build_items',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('text', sa.String(length=300), nullable=False),
        sa.Column('needed', sa.Boolean(), nullable=False),
        sa.Column('done', sa.Boolean(), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_build_items_id', 'build_items', ['id'])
    op.create_index('ix_build_items_storyboard_id', 'build_items', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_build_items_storyboard_id', table_name='build_items')
    op.drop_index('ix_build_items_id', table_name='build_items')
    op.drop_table('build_items')
    op.drop_column('storyboards', 'build_stage')
