"""folders_become_series

A top-level folder can be a series with a colour (issue #480). Folders that
exist stay plain folders. Each Series value in use becomes a series: a
top-level folder of the owner's with that name is used if there is one, and
the projects carrying the value that are not yet filed anywhere move into it.

Revision ID: c5e8a2d4f6b9
Revises: b3d6f8a1c4e7
Create Date: 2026-12-13 19:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c5e8a2d4f6b9'
down_revision: Union[str, None] = 'b3d6f8a1c4e7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLOURS = 8

folders = sa.table(
    'project_folders',
    sa.column('id', sa.Integer), sa.column('user_id', sa.Integer), sa.column('name', sa.String),
    sa.column('parent_folder_id', sa.Integer), sa.column('position', sa.Integer),
    sa.column('kind', sa.String), sa.column('colour', sa.Integer),
)
projects = sa.table(
    'storyboards',
    sa.column('id', sa.Integer), sa.column('user_id', sa.Integer), sa.column('series', sa.String),
    sa.column('folder_id', sa.Integer),
)


def make_series_from_names(connection) -> None:
    """A series for each Series value in use, holding its unfiled projects."""
    rows = connection.execute(
        sa.select(projects.c.user_id, projects.c.series)
        .where(projects.c.series.isnot(None), projects.c.series != '')
        .distinct().order_by(projects.c.user_id, projects.c.series)
    ).all()
    made = {}  # user id -> how many series they have so far
    for user_id, name in rows:
        top_level = connection.execute(
            sa.select(folders.c.id, folders.c.name)
            .where(folders.c.user_id == user_id, folders.c.parent_folder_id.is_(None))
        ).all()
        colour = made.get(user_id, 0) % COLOURS + 1
        made[user_id] = made.get(user_id, 0) + 1
        match = next((fid for fid, fname in top_level if fname.strip().lower() == name.strip().lower()), None)
        if match is None:
            match = connection.execute(
                folders.insert().values(user_id=user_id, name=name, position=len(top_level),
                                        kind='series', colour=colour).returning(folders.c.id)
            ).scalar()
        else:
            connection.execute(folders.update().where(folders.c.id == match).values(kind='series', colour=colour))
        connection.execute(
            projects.update()
            .where(projects.c.user_id == user_id, projects.c.series == name, projects.c.folder_id.is_(None))
            .values(folder_id=match)
        )


def upgrade() -> None:
    op.add_column('project_folders', sa.Column('kind', sa.String(length=10), nullable=False, server_default='folder'))
    op.add_column('project_folders', sa.Column('colour', sa.Integer(), nullable=True))
    make_series_from_names(op.get_bind())


def downgrade() -> None:
    # The series made from names stay as folders, with their projects in them
    op.drop_column('project_folders', 'colour')
    op.drop_column('project_folders', 'kind')
