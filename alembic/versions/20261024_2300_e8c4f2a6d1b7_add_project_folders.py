"""add_project_folders

Revision ID: e8c4f2a6d1b7
Revises: d5a1e7c3b9f2
Create Date: 2026-10-24 23:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e8c4f2a6d1b7'
down_revision: Union[str, None] = 'd5a1e7c3b9f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'project_folders',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('parent_folder_id', sa.Integer(), sa.ForeignKey('project_folders.id', ondelete='CASCADE'), nullable=True),
        sa.Column('position', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_project_folders_id', 'project_folders', ['id'])
    op.create_index('ix_project_folders_user_id', 'project_folders', ['user_id'])
    with op.batch_alter_table('storyboards') as batch:
        batch.add_column(sa.Column('folder_id', sa.Integer(), nullable=True))
        batch.create_foreign_key(
            'fk_storyboards_folder_id', 'project_folders', ['folder_id'], ['id'], ondelete='SET NULL'
        )
        batch.create_index('ix_storyboards_folder_id', ['folder_id'])


def downgrade() -> None:
    with op.batch_alter_table('storyboards') as batch:
        batch.drop_index('ix_storyboards_folder_id')
        batch.drop_constraint('fk_storyboards_folder_id', type_='foreignkey')
        batch.drop_column('folder_id')
    op.drop_index('ix_project_folders_user_id', table_name='project_folders')
    op.drop_index('ix_project_folders_id', table_name='project_folders')
    op.drop_table('project_folders')
