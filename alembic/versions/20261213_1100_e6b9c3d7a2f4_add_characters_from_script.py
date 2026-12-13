"""add_characters_from_script

Characters found in the script on each save (issues #328 and #355).
characters.from_script marks one the script added and nobody has edited, so
it goes when the script stops naming it; characters.aliases holds the names
merged into it; storyboards.dismissed_characters holds names found in
capitals that the owner deleted, so they are not found again.

Revision ID: e6b9c3d7a2f4
Revises: d4a8e2f6b1c9
Create Date: 2026-12-13 11:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e6b9c3d7a2f4'
down_revision: Union[str, None] = 'd4a8e2f6b1c9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('characters', sa.Column('from_script', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column('characters', sa.Column('aliases', sa.JSON(), nullable=True))
    op.add_column('storyboards', sa.Column('dismissed_characters', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboards', 'dismissed_characters')
    op.drop_column('characters', 'aliases')
    op.drop_column('characters', 'from_script')
