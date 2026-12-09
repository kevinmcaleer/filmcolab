"""add_storyboard_invitations

Revision ID: c8f3d0e5b2a7
Revises: b7e2c9d4a1f6
Create Date: 2026-11-10 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c8f3d0e5b2a7'
down_revision: Union[str, None] = 'b7e2c9d4a1f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'storyboard_invitations',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(),
                  sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('email', sa.String(255), nullable=False),
        sa.Column('role', sa.String(20), nullable=False, server_default='viewer'),
        sa.Column('token', sa.String(64), nullable=False),
        sa.Column('invited_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('accepted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('accepted_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.UniqueConstraint('storyboard_id', 'email', name='uq_storyboard_invitations_storyboard_email'),
    )
    op.create_index('ix_storyboard_invitations_id', 'storyboard_invitations', ['id'])
    op.create_index('ix_storyboard_invitations_storyboard_id', 'storyboard_invitations', ['storyboard_id'])
    op.create_index('ix_storyboard_invitations_token', 'storyboard_invitations', ['token'], unique=True)


def downgrade() -> None:
    op.drop_index('ix_storyboard_invitations_token', table_name='storyboard_invitations')
    op.drop_index('ix_storyboard_invitations_storyboard_id', table_name='storyboard_invitations')
    op.drop_index('ix_storyboard_invitations_id', table_name='storyboard_invitations')
    op.drop_table('storyboard_invitations')
