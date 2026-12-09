"""add_workflow_steps

Workflow templates and per-project workflow steps (issue #198).

Revision ID: a7d2f9c4e1b8
Revises: c5f7b9d1e3a2
Create Date: 2026-12-09 03:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7d2f9c4e1b8'
down_revision: Union[str, None] = 'c5f7b9d1e3a2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'workflow_templates',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, unique=True),
        sa.Column('steps', sa.JSON(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_workflow_templates_id', 'workflow_templates', ['id'])
    op.create_table(
        'project_steps',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('key', sa.String(40), nullable=False),
        sa.Column('name', sa.String(120), nullable=False),
        sa.Column('stage', sa.String(20), nullable=False),
        sa.Column('kind', sa.String(10), nullable=False, server_default='human'),
        sa.Column('auto', sa.String(30), nullable=True),
        sa.Column('page', sa.String(20), nullable=True),
        sa.Column('status', sa.String(10), nullable=False, server_default='todo'),
        sa.Column('done_by', sa.String(120), nullable=True),
        sa.Column('done_by_user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('output_url', sa.String(500), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_project_steps_id', 'project_steps', ['id'])
    op.create_index('ix_project_steps_storyboard_id', 'project_steps', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_project_steps_storyboard_id', table_name='project_steps')
    op.drop_index('ix_project_steps_id', table_name='project_steps')
    op.drop_table('project_steps')
    op.drop_index('ix_workflow_templates_id', table_name='workflow_templates')
    op.drop_table('workflow_templates')
