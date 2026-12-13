"""merge_wpm_chain_and_old_merge

PR #342 brought in a1c5e8f2d4b7, a merge written while its branch still had
two heads. Main had already put script versions after channel learnings and
built on it (words per minute, templates, writing style, characters), so that
merge became a second head and `alembic upgrade head` stopped working on
start-up. This joins the two. No schema change.

Revision ID: f1d4b8e2c6a9
Revises: a1c5e8f2d4b7, e6b9c3d7a2f4
Create Date: 2026-12-13 11:30:00.000000

"""
from typing import Sequence, Union


# revision identifiers, used by Alembic.
revision: str = 'f1d4b8e2c6a9'
down_revision: Union[str, Sequence[str], None] = ('a1c5e8f2d4b7', 'e6b9c3d7a2f4')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
