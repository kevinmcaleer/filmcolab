"""add_project_documents

Project documents (issue #454): a video's brief, research, outline and the
rest as markdown on the project, with their earlier versions.

Revision ID: e4a7c9b2d6f1
Revises: d7a1c3e5b8f2
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e4a7c9b2d6f1'
down_revision: Union[str, None] = 'd7a1c3e5b8f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'project_documents',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('kind', sa.String(length=30), nullable=False, server_default='note'),
        sa.Column('title', sa.String(length=200), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('markdown', sa.Text(), nullable=False, server_default=''),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='draft'),
        sa.Column('updated_by', sa.String(length=120), nullable=True),
        sa.Column('updated_source', sa.String(length=10), nullable=True),
        sa.Column('updated_by_user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_project_documents_id', 'project_documents', ['id'])
    op.create_index('ix_project_documents_storyboard_id', 'project_documents', ['storyboard_id'])
    op.create_table(
        'project_document_versions',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('document_id', sa.Integer(), sa.ForeignKey('project_documents.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('markdown', sa.Text(), nullable=False),
        sa.Column('written_by', sa.String(length=120), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_project_document_versions_id', 'project_document_versions', ['id'])
    op.create_index('ix_project_document_versions_document_id', 'project_document_versions', ['document_id'])


def downgrade() -> None:
    op.drop_index('ix_project_document_versions_document_id', table_name='project_document_versions')
    op.drop_index('ix_project_document_versions_id', table_name='project_document_versions')
    op.drop_table('project_document_versions')
    op.drop_index('ix_project_documents_storyboard_id', table_name='project_documents')
    op.drop_index('ix_project_documents_id', table_name='project_documents')
    op.drop_table('project_documents')
