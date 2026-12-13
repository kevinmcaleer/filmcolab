"""
Tests for series and seasons (issue #480): a top-level folder is a series with
a colour, a folder inside it is a season, and the Series field of a project
follows the series it is filed in.
"""
import importlib.util
from pathlib import Path

import pytest

from app.models import ProjectFolder, Storyboard

MIGRATION = Path(__file__).parent.parent / "alembic/versions/20261213_1900_c5e8a2d4f6b9_folders_become_series.py"


def folder(client, headers, name, **more):
    response = client.post("/api/folders", headers=headers, json={"name": name, **more})
    assert response.status_code == 201, response.text
    return response.json()


def change(client, headers, folder_id, **changes):
    response = client.put(f"/api/folders/{folder_id}", headers=headers, json=changes)
    assert response.status_code == 200, response.text
    return response.json()


def project(client, headers, project_id):
    return client.get(f"/api/storyboards/{project_id}", headers=headers).json()


def file_in(client, headers, project_id, folder_id, **more):
    response = client.put(f"/api/storyboards/{project_id}", headers=headers, json={"folder_id": folder_id, **more})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def board(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Rover part 1")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    return sb


class TestSeries:

    def test_a_new_top_level_folder_is_a_series_with_the_next_colour(self, client, auth_headers):
        first = folder(client, auth_headers, "Rover")
        second = folder(client, auth_headers, "Shorts")
        assert (first["kind"], first["colour"]) == ("series", 1)
        assert second["colour"] == 2

    def test_a_season_has_no_colour_of_its_own(self, client, auth_headers):
        series = folder(client, auth_headers, "Rover")
        season = folder(client, auth_headers, "Season 2", parent_folder_id=series["id"])
        assert season["colour"] is None

    def test_a_plain_folder_can_be_asked_for(self, client, auth_headers):
        plain = folder(client, auth_headers, "Client work", kind="folder")
        assert (plain["kind"], plain["colour"]) == ("folder", None)

    def test_the_colour_can_be_chosen_and_must_be_one_of_eight(self, client, auth_headers):
        series = folder(client, auth_headers, "Rover")
        assert change(client, auth_headers, series["id"], colour=5)["colour"] == 5
        refused = client.put(f"/api/folders/{series['id']}", headers=auth_headers, json={"colour": 9})
        assert refused.status_code == 422


class TestSeriesFieldFollowsTheFolder:

    def test_filing_in_a_series_names_it_and_gives_its_colour(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover", colour=4)
        filed = file_in(client, auth_headers, board.id, series["id"])
        assert (filed["series"], filed["series_colour"]) == ("Rover", 4)

    def test_a_season_carries_its_series(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        season = folder(client, auth_headers, "Season 2", parent_folder_id=series["id"])
        assert file_in(client, auth_headers, board.id, season["id"])["series"] == "Rover"

    def test_leaving_a_series_clears_the_name(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        file_in(client, auth_headers, board.id, series["id"])
        out = file_in(client, auth_headers, board.id, None)
        assert (out["series"], out["series_colour"]) == (None, None)

    def test_a_plain_folder_leaves_what_was_typed(self, client, auth_headers, board):
        plain = folder(client, auth_headers, "Client work", kind="folder")
        filed = file_in(client, auth_headers, board.id, plain["id"], series="Acme")
        assert (filed["series"], filed["series_colour"]) == ("Acme", None)

    def test_typing_another_series_inside_one_changes_nothing(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        file_in(client, auth_headers, board.id, series["id"])
        typed = client.put(f"/api/storyboards/{board.id}", headers=auth_headers, json={"series": "Other"}).json()
        assert typed["series"] == "Rover"

    def test_renaming_a_series_renames_it_on_its_projects(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        file_in(client, auth_headers, board.id, series["id"])
        change(client, auth_headers, series["id"], name="Mars rover")
        assert project(client, auth_headers, board.id)["series"] == "Mars rover"

    def test_a_folder_moved_into_a_series_joins_it_and_leaves_it_again(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        plain = folder(client, auth_headers, "Extras", kind="folder")
        file_in(client, auth_headers, board.id, plain["id"])
        change(client, auth_headers, plain["id"], parent_folder_id=series["id"])
        assert project(client, auth_headers, board.id)["series"] == "Rover"
        change(client, auth_headers, plain["id"], parent_folder_id=None)
        assert project(client, auth_headers, board.id)["series"] is None

    def test_a_series_made_plain_keeps_the_name_as_text_and_drops_the_colour_from_covers(
            self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        file_in(client, auth_headers, board.id, series["id"])
        change(client, auth_headers, series["id"], kind="folder")
        now = project(client, auth_headers, board.id)
        assert (now["series"], now["series_colour"]) == ("Rover", None)

    def test_a_plain_folder_made_a_series_names_its_projects(self, client, auth_headers, board):
        plain = folder(client, auth_headers, "Client work", kind="folder")
        file_in(client, auth_headers, board.id, plain["id"])
        changed = change(client, auth_headers, plain["id"], kind="series")
        assert changed["colour"] == 1
        assert project(client, auth_headers, board.id)["series"] == "Client work"

    def test_deleting_a_series_keeps_the_name_on_its_projects(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover")
        file_in(client, auth_headers, board.id, series["id"])
        client.delete(f"/api/folders/{series['id']}", headers=auth_headers)
        now = project(client, auth_headers, board.id)
        assert (now["series"], now["folder_id"]) == ("Rover", None)

    def test_a_project_started_in_a_series_belongs_to_it(self, client, auth_headers):
        series = folder(client, auth_headers, "Rover")
        made = client.post("/api/storyboards", headers=auth_headers,
                           json={"title": "Rover part 2", "folder_id": series["id"]}).json()
        assert made["series"] == "Rover"

    def test_the_list_sends_each_cover_its_series_colour(self, client, auth_headers, board):
        series = folder(client, auth_headers, "Rover", colour=6)
        file_in(client, auth_headers, board.id, series["id"])
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert [sb["series_colour"] for sb in listed] == [6]


class TestEpisodeOrder:
    """A series' projects in episode order (issue #482)."""

    def order(self, client, headers, ids, folder_id=None):
        return client.put("/api/storyboards/order", headers=headers, json={"folder_id": folder_id, "storyboard_ids": ids})

    @pytest.fixture
    def three(self, db, test_user):
        made = [Storyboard(user_id=test_user.id, title=title) for title in ("One", "Two", "Three")]
        db.add_all(made)
        db.commit()
        return [sb.id for sb in made]

    def positions(self, client, headers):
        listed = client.get("/api/storyboards", headers=headers).json()["storyboards"]
        return {sb["title"]: sb["series_position"] for sb in listed}

    def test_the_order_given_is_kept_and_the_projects_are_filed(self, client, premium_auth_headers, db, premium_user):
        made = [Storyboard(user_id=premium_user.id, title=title) for title in ("One", "Two", "Three")]
        db.add_all(made)
        db.commit()
        one, two, three = (sb.id for sb in made)
        series = folder(client, premium_auth_headers, "Rover")
        response = self.order(client, premium_auth_headers, [three, one, two], series["id"])
        assert response.status_code == 204
        assert self.positions(client, premium_auth_headers) == {"Three": 0, "One": 1, "Two": 2}
        assert project(client, premium_auth_headers, one)["series"] == "Rover"

    def test_dropping_on_no_folder_takes_it_out_of_its_series(self, client, auth_headers, three):
        series = folder(client, auth_headers, "Rover")
        self.order(client, auth_headers, three, series["id"])
        self.order(client, auth_headers, [three[0]])
        out = project(client, auth_headers, three[0])
        assert (out["folder_id"], out["series"]) == (None, None)

    def test_a_new_episode_goes_last(self, client, premium_auth_headers):
        series = folder(client, premium_auth_headers, "Rover")
        made = [client.post("/api/storyboards", headers=premium_auth_headers,
                            json={"title": title, "folder_id": series["id"]}).json() for title in ("One", "Two")]
        assert [sb["series_position"] for sb in made] == [0, 1]

    def test_only_your_own_projects_and_folders(self, client, auth_headers, premium_auth_headers, three):
        theirs = folder(client, premium_auth_headers, "Theirs")
        assert self.order(client, auth_headers, three, theirs["id"]).status_code == 404
        mine = folder(client, premium_auth_headers, "Mine")
        assert self.order(client, premium_auth_headers, three, mine["id"]).status_code == 404


class TestSeriesFromNamesInUse:
    """The migration: one series per Series value, holding its unfiled projects."""

    @pytest.fixture
    def migrate(self, db):
        spec = importlib.util.spec_from_file_location("folders_become_series", MIGRATION)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        def run():
            db.commit()
            module.make_series_from_names(db.connection())
            db.commit()
            db.expire_all()
        return run

    def test_each_name_becomes_a_series_with_its_projects(self, db, test_user, migrate):
        db.add_all([Storyboard(user_id=test_user.id, title="A", series="Rover"),
                    Storyboard(user_id=test_user.id, title="B", series="Rover"),
                    Storyboard(user_id=test_user.id, title="C", series="Shorts"),
                    Storyboard(user_id=test_user.id, title="D")])
        migrate()
        made = {f.name: f for f in db.query(ProjectFolder).all()}
        assert {name: (f.kind, f.colour) for name, f in made.items()} == {
            "Rover": ("series", 1), "Shorts": ("series", 2)}
        filed = {sb.title: sb.folder_id for sb in db.query(Storyboard).all()}
        assert filed == {"A": made["Rover"].id, "B": made["Rover"].id, "C": made["Shorts"].id, "D": None}

    def test_a_folder_of_the_same_name_is_used_and_filed_projects_stay_put(self, db, test_user, migrate):
        rover = ProjectFolder(user_id=test_user.id, name="rover", kind="folder")
        other = ProjectFolder(user_id=test_user.id, name="2026", kind="folder")
        db.add_all([rover, other])
        db.flush()
        db.add_all([Storyboard(user_id=test_user.id, title="A", series="Rover"),
                    Storyboard(user_id=test_user.id, title="B", series="Rover", folder_id=other.id)])
        migrate()
        assert db.query(ProjectFolder).count() == 2
        assert (rover.kind, rover.colour, other.kind) == ("series", 1, "folder")
        assert {sb.title: sb.folder_id for sb in db.query(Storyboard).all()} == {"A": rover.id, "B": other.id}
