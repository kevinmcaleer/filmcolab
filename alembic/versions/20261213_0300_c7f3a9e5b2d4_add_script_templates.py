"""add_script_templates

A person's own script templates, saved from a project (issue #321).

Revision ID: c7f3a9e5b2d4
Revises: b6e2d8f4a1c3
Create Date: 2026-12-13 03:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c7f3a9e5b2d4'
down_revision: Union[str, None] = 'b6e2d8f4a1c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'script_templates',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('description', sa.String(length=255), nullable=True),
        sa.Column('markdown', sa.Text(), nullable=False),
        sa.Column('video_format', sa.String(length=20), nullable=True),
        sa.Column('hook_style', sa.String(length=120), nullable=True),
        sa.Column('target_seconds', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_script_templates_id', 'script_templates', ['id'])
    op.create_index('ix_script_templates_user_id', 'script_templates', ['user_id'])


def downgrade() -> None:
    op.drop_index('ix_script_templates_user_id', table_name='script_templates')
    op.drop_index('ix_script_templates_id', table_name='script_templates')
    op.drop_table('script_templates')
