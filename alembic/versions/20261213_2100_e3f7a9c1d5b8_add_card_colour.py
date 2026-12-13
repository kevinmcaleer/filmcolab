"""add_card_colour

A pastel a person gives a shot card to organise the storyboard (issue #22).
NULL means no colour.

Revision ID: e3f7a9c1d5b8
Revises: e9b4d6f8a1c3
Create Date: 2026-12-13 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e3f7a9c1d5b8'
down_revision: Union[str, None] = 'e9b4d6f8a1c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('cards', sa.Column('colour', sa.String(length=16), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('cards') as batch_op:
        batch_op.drop_column('colour')
