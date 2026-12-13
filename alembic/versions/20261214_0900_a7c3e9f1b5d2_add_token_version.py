"""add_token_version

Sign out everywhere (issue #94): every login token carries the user's
token_version, and raising it turns all of that user's tokens away.

Revision ID: a7c3e9f1b5d2
Revises: f4c8a1d6e3b9
Create Date: 2026-12-14 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7c3e9f1b5d2'
down_revision: Union[str, None] = 'f4c8a1d6e3b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.add_column(sa.Column('token_version', sa.Integer(), nullable=False, server_default='0'))


def downgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.drop_column('token_version')
