"""add_project_stages

A workflow stage on each project and a log of stage changes (issue #197).
Existing projects start in Script.

Revision ID: e2b7d5a9c3f1
Revises: c8f3d0e5b2a7
Create Date: 2026-12-09 01:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e2b7d5a9c3f1'
down_revision: Union[str, None] = 'c8f3d0e5b2a7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('storyboards') as batch:
        batch.add_column(sa.Column('stage', sa.String(20), nullable=False, server_default='script'))
        batch.create_index('ix_storyboards_stage', ['stage'])
    op.create_table(
        'project_stage_changes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('from_stage', sa.String(20), nullable=True),
        sa.Column('to_stage', sa.String(20), nullable=False),
        sa.Column('changed_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('changed_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_project_stage_changes_id', 'project_stage_changes', ['id'])
    op.create_index('ix_project_stage_changes_storyboard_id', 'project_stage_changes', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_project_stage_changes_storyboard_id', table_name='project_stage_changes')
    op.drop_index('ix_project_stage_changes_id', table_name='project_stage_changes')
    op.drop_table('project_stage_changes')
    with op.batch_alter_table('storyboards') as batch:
        batch.drop_index('ix_storyboards_stage')
        batch.drop_column('stage')
