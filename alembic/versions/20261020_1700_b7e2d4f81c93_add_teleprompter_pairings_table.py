"""add_teleprompter_pairings_table

Revision ID: b7e2d4f81c93
Revises: a3f8c9d12e45
Create Date: 2026-10-20 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e2d4f81c93'
down_revision: Union[str, None] = 'a3f8c9d12e45'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'teleprompter_pairings',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('code', sa.String(64), nullable=False),
        sa.Column('storyboard_id', sa.Integer(), nullable=False),
        sa.Column('created_by_user_id', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('used_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['storyboard_id'], ['storyboards.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['created_by_user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_teleprompter_pairings_id'), 'teleprompter_pairings', ['id'], unique=False)
    op.create_index(op.f('ix_teleprompter_pairings_code'), 'teleprompter_pairings', ['code'], unique=True)
    op.create_index(op.f('ix_teleprompter_pairings_storyboard_id'), 'teleprompter_pairings', ['storyboard_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_teleprompter_pairings_storyboard_id'), table_name='teleprompter_pairings')
    op.drop_index(op.f('ix_teleprompter_pairings_code'), table_name='teleprompter_pairings')
    op.drop_index(op.f('ix_teleprompter_pairings_id'), table_name='teleprompter_pairings')
    op.drop_table('teleprompter_pairings')
