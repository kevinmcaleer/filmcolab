"""unique_storyboard_collaborators

Revision ID: b7e2c9d4a1f6
Revises: d8a3c6e1f4b2
Create Date: 2026-11-10 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'b7e2c9d4a1f6'
down_revision: Union[str, None] = 'd8a3c6e1f4b2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CONSTRAINT = 'uq_storyboard_collaborators_storyboard_user'


def upgrade() -> None:
    # Ownership comes only from storyboards.user_id (Issue #133)
    op.execute("UPDATE storyboard_collaborators SET role = 'EDITOR' WHERE role = 'OWNER'")
    op.execute(
        "DELETE FROM storyboard_collaborators WHERE user_id = "
        "(SELECT s.user_id FROM storyboards s WHERE s.id = storyboard_collaborators.storyboard_id)"
    )
    op.execute(
        "DELETE FROM storyboard_collaborators WHERE id NOT IN "
        "(SELECT keep_id FROM (SELECT MIN(id) AS keep_id FROM storyboard_collaborators "
        "GROUP BY storyboard_id, user_id) AS keepers)"
    )
    with op.batch_alter_table('storyboard_collaborators') as batch:
        batch.create_unique_constraint(CONSTRAINT, ['storyboard_id', 'user_id'])


def downgrade() -> None:
    with op.batch_alter_table('storyboard_collaborators') as batch:
        batch.drop_constraint(CONSTRAINT, type_='unique')
