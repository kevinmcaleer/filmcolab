"""move_script_notes_to_end

The Notes panel's `// Notes` block now lives at the end of the script, out
of the way of the writing. Scripts written while it went at the top have
their block moved to the end once. Saved versions keep what they were.

Revision ID: e7b3d9f1a2c4
Revises: d4a8c6e2f1b7
Create Date: 2026-12-16 13:00:00.000000

"""
import re
from typing import Optional, Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e7b3d9f1a2c4'
down_revision: Union[str, None] = 'd4a8c6e2f1b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A copy of app/services/script_notes.py as it was written, so this
# migration means the same thing however that file changes later
NOTES_HEADING = re.compile(r"^\s*//\s*notes\s*$", re.I)


def notes_at_end(text: Optional[str]) -> Optional[str]:
    if not text:
        return text
    lines = text.split("\n")
    start = next((index for index, line in enumerate(lines) if NOTES_HEADING.match(line)), None)
    if start is None:
        return text
    end = start + 1
    while end < len(lines) and lines[end].strip().startswith("//"):
        end += 1
    if not any(line.strip() for line in lines[end:]):
        return text
    notes = lines[start:end]
    if end < len(lines) and not lines[end].strip():
        end += 1
    rest = lines[:start] + lines[end:]
    return "\n".join(rest).rstrip() + "\n\n" + "\n".join(notes) + "\n"


def upgrade() -> None:
    bind = op.get_bind()
    storyboards = sa.table('storyboards', sa.column('id', sa.Integer), sa.column('script_markdown', sa.Text))
    rows = bind.execute(sa.select(storyboards.c.id, storyboards.c.script_markdown)
                        .where(storyboards.c.script_markdown.ilike('%notes%'))).fetchall()
    for row in rows:
        moved = notes_at_end(row.script_markdown)
        if moved != row.script_markdown:
            bind.execute(storyboards.update().where(storyboards.c.id == row.id).values(script_markdown=moved))


def downgrade() -> None:
    # The notes are found wherever they are, so nothing needs to move back
    pass
