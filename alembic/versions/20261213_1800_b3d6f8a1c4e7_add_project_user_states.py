"""add_project_user_states

One person's pin and last-opened time for one project (issue #478), so the
projects page's Pinned and Recent rows are each person's own.

Revision ID: b3d6f8a1c4e7
Revises: a9c2e5f7b3d1
Create Date: 2026-12-13 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3d6f8a1c4e7'
down_revision: Union[str, None] = 'a9c2e5f7b3d1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'project_user_states',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('storyboard_id', sa.Integer(), nullable=False),
        sa.Column('pinned_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('last_opened_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['storyboard_id'], ['storyboards.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', 'storyboard_id', name='uq_project_user_states_user_storyboard'),
    )
    op.create_index('ix_project_user_states_id', 'project_user_states', ['id'])
    op.create_index('ix_project_user_states_user_id', 'project_user_states', ['user_id'])
    op.create_index('ix_project_user_states_storyboard_id', 'project_user_states', ['storyboard_id'])


def downgrade() -> None:
    op.drop_index('ix_project_user_states_storyboard_id', table_name='project_user_states')
    op.drop_index('ix_project_user_states_user_id', table_name='project_user_states')
    op.drop_index('ix_project_user_states_id', table_name='project_user_states')
    op.drop_table('project_user_states')
