"""add_coach_replies_to_comments

A reply in a comment thread can be the AI coach's answer: `ai_model` names
the model that wrote it (null for a person's comment) and `suggestion` is
the rewrite it offers for the words the thread is pinned to.

Revision ID: f1c5a8e3b7d2
Revises: e7b3d9f1a2c4
Create Date: 2026-12-16 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f1c5a8e3b7d2'
down_revision: Union[str, None] = 'e7b3d9f1a2c4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('comments', sa.Column('ai_model', sa.String(length=120), nullable=True))
    op.add_column('comments', sa.Column('suggestion', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('comments', 'suggestion')
    op.drop_column('comments', 'ai_model')
