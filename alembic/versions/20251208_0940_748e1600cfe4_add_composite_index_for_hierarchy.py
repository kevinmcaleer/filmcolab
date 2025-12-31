"""add_composite_index_for_hierarchy

Revision ID: 748e1600cfe4
Revises: f963df805015
Create Date: 2025-12-08 09:40:31.697558

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '748e1600cfe4'
down_revision: Union[str, None] = 'f963df805015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add composite index for efficient querying of shots within scenes
    op.create_index(
        'ix_cards_parent_position',
        'cards',
        ['parent_card_id', 'position'],
        unique=False
    )

    # Add index for querying scenes (cards with null parent)
    op.create_index(
        'ix_cards_storyboard_type_position',
        'cards',
        ['storyboard_id', 'card_type', 'position'],
        unique=False
    )


def downgrade() -> None:
    op.drop_index('ix_cards_storyboard_type_position', table_name='cards')
    op.drop_index('ix_cards_parent_position', table_name='cards')
