"""add_writing_style

Film or YouTube words and menus in the script editor (issue #325): a
project's own choice, and a person's default for their projects. NULL on a
project means the owner's default; NULL on a person means "tell from the
script" (scene headings with INT. or EXT. mean Film).

Revision ID: d4a8e2f6b1c9
Revises: c7f3a9e5b2d4
Create Date: 2026-12-13 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4a8e2f6b1c9'
down_revision: Union[str, None] = 'c7f3a9e5b2d4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('storyboards', sa.Column('writing_style', sa.String(length=10), nullable=True))
    op.add_column('users', sa.Column('writing_style', sa.String(length=10), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'writing_style')
    op.drop_column('storyboards', 'writing_style')
