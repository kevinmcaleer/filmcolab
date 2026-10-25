"""pin_comments_to_script

Revision ID: a2d6f9c4e1b8
Revises: f3b8d1a6c2e9
Create Date: 2026-10-25 11:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a2d6f9c4e1b8'
down_revision: Union[str, None] = 'f3b8d1a6c2e9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('comments') as batch:
        batch.add_column(sa.Column('parent_id', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('anchor_from', sa.Integer(), nullable=False, server_default='0'))
        batch.add_column(sa.Column('anchor_to', sa.Integer(), nullable=False, server_default='0'))
        batch.add_column(sa.Column('quote', sa.Text(), nullable=False, server_default=''))
        batch.add_column(sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column('resolved_by', sa.String(50), nullable=True))
        batch.create_foreign_key(
            'fk_comments_parent_id', 'comments', ['parent_id'], ['id'], ondelete='CASCADE'
        )
        batch.create_index('ix_comments_parent_id', ['parent_id'])


def downgrade() -> None:
    with op.batch_alter_table('comments') as batch:
        batch.drop_index('ix_comments_parent_id')
        batch.drop_constraint('fk_comments_parent_id', type_='foreignkey')
        batch.drop_column('resolved_by')
        batch.drop_column('resolved_at')
        batch.drop_column('quote')
        batch.drop_column('anchor_to')
        batch.drop_column('anchor_from')
        batch.drop_column('parent_id')
