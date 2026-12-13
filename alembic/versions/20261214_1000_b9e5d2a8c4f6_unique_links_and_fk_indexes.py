"""unique_links_and_fk_indexes

Constraints and indexes from the codebase review (issue #65):
- one account per user, and a character, location or prop linked to a card
  once, enforced in the database (duplicates are removed first, keeping the
  oldest row, or for accounts the one with a subscription);
- indexes on foreign keys that list pages filter by.

Revision ID: b9e5d2a8c4f6
Revises: f3c9a1e7b5d8
Create Date: 2026-12-14 10:00:00.000000

"""
import logging
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b9e5d2a8c4f6'
down_revision: Union[str, None] = 'f3c9a1e7b5d8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger("alembic.runtime.migration")

UNIQUE = [
    ('accounts', 'uq_accounts_user_id', ['user_id']),
    ('card_cast', 'uq_card_cast_card_character', ['card_id', 'character_id']),
    ('card_locations', 'uq_card_locations_card_location', ['card_id', 'location_id']),
    ('card_props', 'uq_card_props_card_prop', ['card_id', 'prop_id']),
]

INDEXES = [
    ('storyboards', 'user_id'),
    ('comments', 'storyboard_id'),
    ('storyboard_collaborators', 'user_id'),
    ('card_images', 'card_id'),
    ('email_verification_tokens', 'user_id'),
]


# A user's paid account wins over a stray free one, then the oldest
KEEP_ACCOUNT = """
DELETE FROM accounts WHERE EXISTS (
    SELECT 1 FROM accounts AS other WHERE other.user_id = accounts.user_id AND (
        (other.stripe_subscription_id IS NOT NULL AND accounts.stripe_subscription_id IS NULL)
        OR ((other.stripe_subscription_id IS NULL) = (accounts.stripe_subscription_id IS NULL)
            AND other.id < accounts.id)))
"""


def remove_duplicates(table: str, columns: list) -> None:
    """Delete every row but one for each set of values: the oldest (lowest id)."""
    group = ', '.join(columns)
    sql = KEEP_ACCOUNT if table == 'accounts' else (
        f"DELETE FROM {table} WHERE id NOT IN (SELECT MIN(id) FROM {table} GROUP BY {group})")
    result = op.get_bind().execute(sa.text(sql))
    if result.rowcount:
        logger.warning("Removed %s duplicate rows from %s", result.rowcount, table)


def has_index_on(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    return any(index['column_names'][:1] == [column] for index in inspector.get_indexes(table))


def upgrade() -> None:
    for table, name, columns in UNIQUE:
        remove_duplicates(table, columns)
        with op.batch_alter_table(table) as batch:
            batch.create_unique_constraint(name, columns)
    for table, column in INDEXES:
        if not has_index_on(table, column):
            op.create_index(f'ix_{table}_{column}', table, [column])


def downgrade() -> None:
    for table, column in reversed(INDEXES):
        inspector = sa.inspect(op.get_bind())
        if any(index['name'] == f'ix_{table}_{column}' for index in inspector.get_indexes(table)):
            op.drop_index(f'ix_{table}_{column}', table_name=table)
    for table, name, _ in reversed(UNIQUE):
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint(name, type_='unique')
