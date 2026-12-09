"""add_review_links

Review links for clients and the guest reviewers who open them (issue #237).

Revision ID: e1b5c7d9a3f2
Revises: d8a2f4c6b1e9
Create Date: 2026-12-09 02:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e1b5c7d9a3f2'
down_revision: Union[str, None] = 'd8a2f4c6b1e9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'review_links',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('cut_id', sa.Integer(), sa.ForeignKey('cuts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('token', sa.String(64), nullable=False),
        sa.Column('label', sa.String(255), nullable=False, server_default=''),
        sa.Column('password_hash', sa.String(255), nullable=True),
        sa.Column('created_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('ix_review_links_id', 'review_links', ['id'])
    op.create_index('ix_review_links_cut_id', 'review_links', ['cut_id'])
    op.create_index('ix_review_links_token', 'review_links', ['token'], unique=True)

    op.create_table(
        'guest_reviewers',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('review_link_id', sa.Integer(), sa.ForeignKey('review_links.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(100), nullable=False),
        sa.Column('email', sa.String(255), nullable=False),
        sa.Column('session_token', sa.String(64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('last_seen_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_guest_reviewers_id', 'guest_reviewers', ['id'])
    op.create_index('ix_guest_reviewers_review_link_id', 'guest_reviewers', ['review_link_id'])
    op.create_index('ix_guest_reviewers_session_token', 'guest_reviewers', ['session_token'], unique=True)


def downgrade() -> None:
    op.drop_table('guest_reviewers')
    op.drop_table('review_links')
