"""add_creative_direction

Creative direction (issue #455): each project's locked creative decisions,
its decision log, and each creator's channel profile.

Revision ID: f2b8d4a6c9e3
Revises: e4a7c9b2d6f1
Create Date: 2026-12-13 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f2b8d4a6c9e3'
down_revision: Union[str, None] = 'e4a7c9b2d6f1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'creative_directions',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'),
                  nullable=False, unique=True),
        sa.Column('working_title', sa.String(length=200), nullable=True),
        sa.Column('ab_title', sa.String(length=200), nullable=True),
        sa.Column('title_shortlist', sa.JSON(), nullable=True),
        sa.Column('pillar', sa.String(length=60), nullable=True),
        sa.Column('audience', sa.String(length=200), nullable=True),
        sa.Column('tone', sa.Text(), nullable=True),
        sa.Column('mention_limits', sa.Text(), nullable=True),
        sa.Column('hook', sa.Text(), nullable=True),
        sa.Column('thumbnail', sa.Text(), nullable=True),
        sa.Column('notes', sa.Text(), nullable=True),
        sa.Column('locked', sa.JSON(), nullable=True),
        sa.Column('updated_by', sa.String(length=120), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_creative_directions_id', 'creative_directions', ['id'])
    op.create_table(
        'creative_decisions',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('decision', sa.Text(), nullable=False),
        sa.Column('why', sa.Text(), nullable=True),
        sa.Column('decided_by', sa.String(length=120), nullable=True),
        sa.Column('source', sa.String(length=10), nullable=True),
        sa.Column('decided_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_creative_decisions_id', 'creative_decisions', ['id'])
    op.create_index('ix_creative_decisions_storyboard_id', 'creative_decisions', ['storyboard_id'])
    op.create_table(
        'channel_profiles',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, unique=True),
        sa.Column('voice', sa.Text(), nullable=True),
        sa.Column('pillars', sa.JSON(), nullable=True),
        sa.Column('audiences', sa.JSON(), nullable=True),
        sa.Column('notes', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_channel_profiles_id', 'channel_profiles', ['id'])


def downgrade() -> None:
    op.drop_index('ix_channel_profiles_id', table_name='channel_profiles')
    op.drop_table('channel_profiles')
    op.drop_index('ix_creative_decisions_storyboard_id', table_name='creative_decisions')
    op.drop_index('ix_creative_decisions_id', table_name='creative_decisions')
    op.drop_table('creative_decisions')
    op.drop_index('ix_creative_directions_id', table_name='creative_directions')
    op.drop_table('creative_directions')
