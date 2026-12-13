"""add_slide_styles

Slide styles (epic #451, issue #447): a person's transition and builds for a
whole deck, the style each deck uses and each person's default.

Revision ID: f4c8a1d6e3b9
Revises: e2b7d4f9a6c1
Create Date: 2026-12-13 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4c8a1d6e3b9'
down_revision: Union[str, None] = 'e2b7d4f9a6c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'slide_styles',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(80), nullable=False),
        sa.Column('settings', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_slide_styles_id', 'slide_styles', ['id'])
    op.create_index('ix_slide_styles_user_id', 'slide_styles', ['user_id'])
    op.add_column('slide_decks', sa.Column('style_ref', sa.String(40), nullable=True))
    op.add_column('users', sa.Column('default_slide_style', sa.String(40), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'default_slide_style')
    op.drop_column('slide_decks', 'style_ref')
    op.drop_index('ix_slide_styles_user_id', table_name='slide_styles')
    op.drop_index('ix_slide_styles_id', table_name='slide_styles')
    op.drop_table('slide_styles')
