"""add_script_versions

Earlier versions of each project's script, to look at and restore (epic #303,
issue #300), and who last saved the script so its version is credited.

Revision ID: f8c4d6e0b2a3
Revises: e7b3c5d9a1f2
Create Date: 2026-12-11 13:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f8c4d6e0b2a3'
down_revision: Union[str, None] = 'e7b3c5d9a1f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'script_versions',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('storyboard_id', sa.Integer(), nullable=False),
        sa.Column('markdown', sa.Text(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['storyboard_id'], ['storyboards.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_script_versions_id', 'script_versions', ['id'])
    op.create_index('ix_script_versions_storyboard_id', 'script_versions', ['storyboard_id'])
    with op.batch_alter_table('storyboards') as batch:
        batch.add_column(sa.Column('script_saved_by', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('script_saved_at', sa.DateTime(timezone=True), nullable=True))
        batch.create_foreign_key('fk_storyboards_script_saved_by', 'users', ['script_saved_by'], ['id'],
                                 ondelete='SET NULL')


def downgrade() -> None:
    with op.batch_alter_table('storyboards') as batch:
        batch.drop_constraint('fk_storyboards_script_saved_by', type_='foreignkey')
        batch.drop_column('script_saved_at')
        batch.drop_column('script_saved_by')
    op.drop_index('ix_script_versions_storyboard_id', table_name='script_versions')
    op.drop_index('ix_script_versions_id', table_name='script_versions')
    op.drop_table('script_versions')
