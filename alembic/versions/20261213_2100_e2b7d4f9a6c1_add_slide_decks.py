"""add_slide_decks

A project's slides as markdown, with earlier versions (epic #451, issue #445).

Revision ID: e2b7d4f9a6c1
Revises: d7a1c3e5b8f2
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e2b7d4f9a6c1'
down_revision: Union[str, None] = 'd7a1c3e5b8f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'slide_decks',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'),
                  nullable=False, unique=True),
        sa.Column('markdown', sa.Text(), nullable=False),
        sa.Column('saved_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('saved_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_slide_decks_id', 'slide_decks', ['id'])
    op.create_table(
        'slide_deck_versions',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('deck_id', sa.Integer(), sa.ForeignKey('slide_decks.id', ondelete='CASCADE'), nullable=False),
        sa.Column('markdown', sa.Text(), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_slide_deck_versions_id', 'slide_deck_versions', ['id'])
    op.create_index('ix_slide_deck_versions_deck_id', 'slide_deck_versions', ['deck_id'])


def downgrade() -> None:
    op.drop_index('ix_slide_deck_versions_deck_id', table_name='slide_deck_versions')
    op.drop_index('ix_slide_deck_versions_id', table_name='slide_deck_versions')
    op.drop_table('slide_deck_versions')
    op.drop_index('ix_slide_decks_id', table_name='slide_decks')
    op.drop_table('slide_decks')
