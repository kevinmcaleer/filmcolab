"""add_card_pictures

Your own picture on a shot (issue #329). cards.picture_key names the file in
the media storage (pictures/<storyboard>/<card>-<random>.jpg); picture_bytes
is its size, so storage per plan (issue #251) can count it; picture_width and
picture_height are its pixels after it was made smaller.

Revision ID: a7e3c9d1f5b2
Revises: f1d4b8e2c6a9
Create Date: 2026-12-13 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7e3c9d1f5b2'
down_revision: Union[str, None] = 'f1d4b8e2c6a9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('cards', sa.Column('picture_key', sa.String(length=255), nullable=True))
    op.add_column('cards', sa.Column('picture_bytes', sa.Integer(), nullable=True))
    op.add_column('cards', sa.Column('picture_width', sa.Integer(), nullable=True))
    op.add_column('cards', sa.Column('picture_height', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('cards', 'picture_height')
    op.drop_column('cards', 'picture_width')
    op.drop_column('cards', 'picture_bytes')
    op.drop_column('cards', 'picture_key')
