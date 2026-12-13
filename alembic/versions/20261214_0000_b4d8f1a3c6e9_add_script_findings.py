"""add_script_findings

Script checks (issue #457): review notes and fact checks pinned to script
lines, and impact scores whose Revise verdict holds the Publish steps.

Revision ID: b4d8f1a3c6e9
Revises: a3c9e5b7d1f4
Create Date: 2026-12-14 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b4d8f1a3c6e9'
down_revision: Union[str, None] = 'a3c9e5b7d1f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'script_findings',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('pass_number', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('quote', sa.Text(), nullable=False, server_default=''),
        sa.Column('finding', sa.Text(), nullable=False),
        sa.Column('severity', sa.String(length=10), nullable=True),
        sa.Column('verdict', sa.String(length=40), nullable=True),
        sa.Column('source', sa.Text(), nullable=True),
        sa.Column('suggestion', sa.Text(), nullable=True),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='open'),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('written_by', sa.String(length=120), nullable=True),
        sa.Column('written_source', sa.String(length=12), nullable=True),
        sa.Column('script_saved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('closed_by', sa.String(length=120), nullable=True),
        sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('closed_script_saved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_script_findings_id', 'script_findings', ['id'])
    op.create_index('ix_script_findings_storyboard_id', 'script_findings', ['storyboard_id'])
    op.create_table(
        'impact_scores',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='CASCADE'), nullable=False),
        sa.Column('overall', sa.Integer(), nullable=True),
        sa.Column('verdict', sa.String(length=10), nullable=False),
        sa.Column('dimensions', sa.JSON(), nullable=True),
        sa.Column('summary', sa.Text(), nullable=True),
        sa.Column('written_by', sa.String(length=120), nullable=True),
        sa.Column('written_source', sa.String(length=12), nullable=True),
        sa.Column('cleared_by', sa.String(length=120), nullable=True),
        sa.Column('cleared_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_impact_scores_id', 'impact_scores', ['id'])
    op.create_index('ix_impact_scores_storyboard_id', 'impact_scores', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_impact_scores_storyboard_id', table_name='impact_scores')
    op.drop_index('ix_impact_scores_id', table_name='impact_scores')
    op.drop_table('impact_scores')
    op.drop_index('ix_script_findings_storyboard_id', table_name='script_findings')
    op.drop_index('ix_script_findings_id', table_name='script_findings')
    op.drop_table('script_findings')
