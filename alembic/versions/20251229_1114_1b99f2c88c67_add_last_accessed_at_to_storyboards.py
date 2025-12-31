"""add_last_accessed_at_to_storyboards

Revision ID: 1b99f2c88c67
Revises: 748e1600cfe4
Create Date: 2025-12-29 11:14:08.478230

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '1b99f2c88c67'
down_revision: Union[str, None] = '748e1600cfe4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'storyboards',
        sa.Column('last_accessed_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True)
    )
    # Set existing storyboards' last_accessed_at to their updated_at value
    op.execute("UPDATE storyboards SET last_accessed_at = COALESCE(updated_at, created_at)")


def downgrade() -> None:
    op.drop_column('storyboards', 'last_accessed_at')
