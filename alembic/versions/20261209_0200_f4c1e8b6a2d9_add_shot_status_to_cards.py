"""add_shot_status_to_cards

Shot status (planned, filmed, edited) and a shoot note on each card (issue #199).

Revision ID: f4c1e8b6a2d9
Revises: e2b7d5a9c3f1
Create Date: 2026-12-09 02:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4c1e8b6a2d9'
down_revision: Union[str, None] = 'e2b7d5a9c3f1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('cards') as batch:
        batch.add_column(sa.Column('shot_status', sa.String(10), nullable=False, server_default='planned'))
        batch.add_column(sa.Column('shoot_note', sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('cards') as batch:
        batch.drop_column('shoot_note')
        batch.drop_column('shot_status')
