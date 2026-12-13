"""drop_unused_tables

Drop four tables nothing has ever read or written (issue #66):
- scenes and scene_cards: scenes are cards with card_type SCENE;
- card_versions: script versions (script_versions) replaced it;
- card_comments: comments are pinned to the script (comments).

A table that does hold rows, which no FilmColab code wrote, is kept as
archived_<name> with its foreign keys removed, rather than deleted.

Revision ID: c2f7a4e9d1b3
Revises: b9e5d2a8c4f6
Create Date: 2026-12-14 11:00:00.000000

"""
import logging
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c2f7a4e9d1b3'
down_revision: Union[str, None] = 'b9e5d2a8c4f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger("alembic.runtime.migration")

# Children before parents
TABLES = ['scene_cards', 'scenes', 'card_comments', 'card_versions']


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing = set(inspector.get_table_names())
    for table in TABLES:
        if table not in existing:
            continue
        rows = bind.execute(sa.text(f"SELECT COUNT(*) FROM {table}")).scalar()
        if not rows:
            op.drop_table(table)
            continue
        logger.warning("%s has %s rows; keeping them as archived_%s", table, rows, table)
        with op.batch_alter_table(table) as batch:
            for foreign_key in inspector.get_foreign_keys(table):
                if foreign_key.get('name'):
                    batch.drop_constraint(foreign_key['name'], type_='foreignkey')
        op.rename_table(table, f'archived_{table}')


def downgrade() -> None:
    op.create_table(
        'card_versions',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('card_id', sa.Integer(), sa.ForeignKey('cards.id'), nullable=False),
        sa.Column('version_number', sa.Integer(), nullable=False),
        sa.Column('title', sa.String(255)),
        sa.Column('description', sa.Text()),
        sa.Column('markdown_content', sa.Text()),
        sa.Column('created_by', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        'card_comments',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('card_id', sa.Integer(), sa.ForeignKey('cards.id'), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('comment_text', sa.Text(), nullable=False),
        sa.Column('parent_comment_id', sa.Integer(), sa.ForeignKey('card_comments.id')),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        'scenes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id'), nullable=False),
        sa.Column('title', sa.String(255), nullable=False),
        sa.Column('description', sa.Text()),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        'scene_cards',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('scene_id', sa.Integer(), sa.ForeignKey('scenes.id'), nullable=False),
        sa.Column('card_id', sa.Integer(), sa.ForeignKey('cards.id'), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
    )
