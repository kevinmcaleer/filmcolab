"""remove_card_description_column

Revision ID: 64d35d1c648b
Revises: c4d23f1f5a0c
Create Date: 2025-11-27 22:36:52.349183

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '64d35d1c648b'
down_revision: Union[str, None] = 'c4d23f1f5a0c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column('cards', 'description')


def downgrade() -> None:
    op.add_column('cards', sa.Column('description', sa.Text(), nullable=True))
