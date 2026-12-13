"""add_ideas

Ideas bank (issue #453): ideas that are not projects yet, with status,
rating, priority, rank, topics and the project each became.

Revision ID: a3c9e5b7d1f4
Revises: f2b8d4a6c9e3
Create Date: 2026-12-13 23:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3c9e5b7d1f4'
down_revision: Union[str, None] = 'f2b8d4a6c9e3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ideas',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('title', sa.String(length=200), nullable=False),
        sa.Column('body', sa.Text(), nullable=False, server_default=''),
        sa.Column('status', sa.String(length=12), nullable=False, server_default='draft'),
        sa.Column('rating', sa.Integer(), nullable=True),
        sa.Column('priority', sa.String(length=10), nullable=True),
        sa.Column('rank', sa.Integer(), nullable=True),
        sa.Column('starred', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('topics', sa.JSON(), nullable=True),
        sa.Column('pillar', sa.String(length=60), nullable=True),
        sa.Column('audience', sa.String(length=200), nullable=True),
        sa.Column('difficulty', sa.String(length=30), nullable=True),
        sa.Column('series', sa.String(length=100), nullable=True),
        sa.Column('idea_date', sa.Date(), nullable=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='SET NULL'), nullable=True),
        sa.Column('source_key', sa.String(length=300), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_ideas_id', 'ideas', ['id'])
    op.create_index('ix_ideas_user_id', 'ideas', ['user_id'])
    op.create_index('ix_ideas_storyboard_id', 'ideas', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_ideas_storyboard_id', table_name='ideas')
    op.drop_index('ix_ideas_user_id', table_name='ideas')
    op.drop_index('ix_ideas_id', table_name='ideas')
    op.drop_table('ideas')
