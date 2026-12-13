"""add_schedule

Content calendar and schedule (issue #459): stage due dates and an embargo
on projects, a pencilled-in date on ideas, and each creator's schedule
template with a calendar feed secret.

Revision ID: d8a4c2e6b9f3
Revises: c6e2a8d4f1b7
Create Date: 2026-12-14 02:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd8a4c2e6b9f3'
down_revision: Union[str, None] = 'c6e2a8d4f1b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('stage_dues', sa.JSON(), nullable=True))
    op.add_column('storyboards', sa.Column('embargo_until', sa.DateTime(timezone=True), nullable=True))
    op.add_column('storyboards', sa.Column('embargo_note', sa.Text(), nullable=True))
    op.add_column('ideas', sa.Column('planned_date', sa.Date(), nullable=True))
    op.create_table(
        'schedule_templates',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, unique=True),
        sa.Column('stages', sa.JSON(), nullable=True),
        sa.Column('cadence_days', sa.Integer(), nullable=False, server_default='14'),
        sa.Column('feed_token', sa.String(length=64), nullable=True, unique=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index('ix_schedule_templates_id', 'schedule_templates', ['id'])


def downgrade() -> None:
    op.drop_index('ix_schedule_templates_id', table_name='schedule_templates')
    op.drop_table('schedule_templates')
    op.drop_column('ideas', 'planned_date')
    op.drop_column('storyboards', 'embargo_note')
    op.drop_column('storyboards', 'embargo_until')
    op.drop_column('storyboards', 'stage_dues')
