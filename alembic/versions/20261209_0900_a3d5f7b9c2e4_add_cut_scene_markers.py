"""add_cut_scene_markers

Where an editor placed each scene's start in a cut (issue #250).

Revision ID: a3d5f7b9c2e4
Revises: c8f3d0e5b2a7
Create Date: 2026-12-09 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a3d5f7b9c2e4'
down_revision: Union[str, None] = 'c8f3d0e5b2a7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'cut_scene_markers',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('cut_id', sa.Integer(), sa.ForeignKey('cuts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('card_id', sa.Integer(), sa.ForeignKey('cards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('start_frame', sa.Integer(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint('cut_id', 'card_id', name='uq_cut_scene_markers_cut_card'),
    )
    op.create_index('ix_cut_scene_markers_id', 'cut_scene_markers', ['id'])
    op.create_index('ix_cut_scene_markers_cut_id', 'cut_scene_markers', ['cut_id'])


def downgrade() -> None:
    op.drop_table('cut_scene_markers')
