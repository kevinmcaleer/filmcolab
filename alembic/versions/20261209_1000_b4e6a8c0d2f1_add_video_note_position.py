"""add a point on the frame to video notes

Revision ID: b4e6a8c0d2f1
Revises: a3d5f7b9c2e4
Create Date: 2026-12-09 10:00:00

Notes can point at a spot on the picture (fractions of width and height),
drawn as a callout on the frame (epic #252).
"""
from alembic import op
import sqlalchemy as sa

revision = "b4e6a8c0d2f1"
down_revision = "a3d5f7b9c2e4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("video_notes", sa.Column("pos_x", sa.Float(), nullable=True))
    op.add_column("video_notes", sa.Column("pos_y", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("video_notes", "pos_y")
    op.drop_column("video_notes", "pos_x")
