"""add_rule_to_script_findings

A note from the AI coach can come from one of the channel's own rules ("My
rules" on the channel profile): `rule` keeps that rule's words as they read
when the note was written (issue #627).

Revision ID: a7d3e9c1b5f2
Revises: f1c5a8e3b7d2
Create Date: 2026-12-18 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7d3e9c1b5f2'
down_revision: Union[str, None] = 'f1c5a8e3b7d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('script_findings', sa.Column('rule', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('script_findings', 'rule')
