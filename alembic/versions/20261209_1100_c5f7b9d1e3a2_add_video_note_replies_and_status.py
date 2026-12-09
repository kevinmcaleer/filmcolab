"""add replies, done / won't do and client confirmation to video notes

Revision ID: c5f7b9d1e3a2
Revises: d6a8c0e2f4b5
Create Date: 2026-12-09 11:00:00

Replies point at their thread's first note (parent_id). Owners and editors
mark a thread done or won't do; a client can confirm the outcome (#243, #272).
"""
from alembic import op
import sqlalchemy as sa

revision = "c5f7b9d1e3a2"
down_revision = "d6a8c0e2f4b5"
branch_labels = None
depends_on = None

resolution = sa.Enum("DONE", "WONT_DO", name="videonoteresolution")


def upgrade() -> None:
    bind = op.get_bind()
    resolution.create(bind, checkfirst=True)
    with op.batch_alter_table("video_notes") as batch:
        batch.add_column(sa.Column("parent_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("resolution", resolution, nullable=True))
        batch.add_column(sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("resolved_by", sa.String(length=100), nullable=True))
        batch.add_column(sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("confirmed_by", sa.String(length=100), nullable=True))
        batch.create_foreign_key("fk_video_notes_parent_id", "video_notes", ["parent_id"], ["id"], ondelete="CASCADE")
        batch.create_index("ix_video_notes_parent_id", ["parent_id"])


def downgrade() -> None:
    with op.batch_alter_table("video_notes") as batch:
        batch.drop_index("ix_video_notes_parent_id")
        batch.drop_constraint("fk_video_notes_parent_id", type_="foreignkey")
        for column in ("confirmed_by", "confirmed_at", "resolved_by", "resolved_at", "resolution", "parent_id"):
            batch.drop_column(column)
    resolution.drop(op.get_bind(), checkfirst=True)
