"""add_playhead_to_comments

Comments at the playhead (issue #211): the shot, the offset into it, the
playhead's time in the sequence and the sequence's name.

Revision ID: b3e8f1a6c2d4
Revises: a7d2f9c4e1b8
Create Date: 2026-12-09 05:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3e8f1a6c2d4'
down_revision: Union[str, None] = 'a7d2f9c4e1b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('comments') as batch:
        batch.add_column(sa.Column('card_id', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('offset_seconds', sa.Float(), nullable=True))
        batch.add_column(sa.Column('sequence_seconds', sa.Float(), nullable=True))
        batch.add_column(sa.Column('sequence_name', sa.String(255), nullable=True))
        batch.create_foreign_key('fk_comments_card_id', 'cards', ['card_id'], ['id'], ondelete='SET NULL')
        batch.create_index('ix_comments_card_id', ['card_id'])


def downgrade() -> None:
    with op.batch_alter_table('comments') as batch:
        batch.drop_index('ix_comments_card_id')
        batch.drop_constraint('fk_comments_card_id', type_='foreignkey')
        batch.drop_column('sequence_name')
        batch.drop_column('sequence_seconds')
        batch.drop_column('offset_seconds')
        batch.drop_column('card_id')
