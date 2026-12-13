"""
Tests for project folders: each user's tree of folders on the project chooser.
"""
import pytest
from fastapi import status

from app.models import Storyboard, StoryboardCollaborator, CollaborationRole, ProjectFolder


def create(client, headers, name, parent=None):
    response = client.post("/api/folders", headers=headers, json={"name": name, "parent_folder_id": parent})
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


def folder_names(client, headers):
    return [f["name"] for f in client.get("/api/folders", headers=headers).json()["folders"]]


@pytest.fixture
def board(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Robot build")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    return sb


def move(client, headers, storyboard_id, folder_id):
    return client.put(f"/api/storyboards/{storyboard_id}", headers=headers, json={"folder_id": folder_id})


class TestFolderCrud:

    def test_create_and_list(self, client, auth_headers):
        top = create(client, auth_headers, "YouTube")
        nested = create(client, auth_headers, "2026", parent=top["id"])
        assert nested["parent_folder_id"] == top["id"]
        assert sorted(folder_names(client, auth_headers)) == ["2026", "YouTube"]

    def test_requires_login(self, client):
        assert client.get("/api/folders").status_code == status.HTTP_401_UNAUTHORIZED

    def test_folders_are_per_user(self, client, auth_headers, premium_auth_headers):
        create(client, auth_headers, "Mine")
        assert folder_names(client, premium_auth_headers) == []

    def test_rename(self, client, auth_headers):
        folder = create(client, auth_headers, "Old")
        response = client.put(f"/api/folders/{folder['id']}", headers=auth_headers, json={"name": " New "})
        assert response.json()["name"] == "New"

    def test_blank_names_are_refused(self, client, auth_headers):
        response = client.post("/api/folders", headers=auth_headers, json={"name": ""})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_move_into_another_folder_and_back_to_the_root(self, client, auth_headers):
        a = create(client, auth_headers, "A")
        b = create(client, auth_headers, "B")
        moved = client.put(f"/api/folders/{b['id']}", headers=auth_headers, json={"parent_folder_id": a["id"]}).json()
        assert moved["parent_folder_id"] == a["id"]
        root = client.put(f"/api/folders/{b['id']}", headers=auth_headers, json={"parent_folder_id": None}).json()
        assert root["parent_folder_id"] is None

    def test_rename_alone_keeps_the_parent(self, client, auth_headers):
        a = create(client, auth_headers, "A")
        b = create(client, auth_headers, "B", parent=a["id"])
        renamed = client.put(f"/api/folders/{b['id']}", headers=auth_headers, json={"name": "C"}).json()
        assert renamed["parent_folder_id"] == a["id"]

    @pytest.mark.parametrize("into", ["self", "child"])
    def test_cannot_move_into_itself_or_a_subfolder(self, client, auth_headers, into):
        a = create(client, auth_headers, "A")
        child = create(client, auth_headers, "B", parent=a["id"])
        target = a["id"] if into == "self" else child["id"]
        response = client.put(f"/api/folders/{a['id']}", headers=auth_headers, json={"parent_folder_id": target})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_cannot_nest_under_someone_elses_folder(self, client, auth_headers, premium_auth_headers):
        theirs = create(client, premium_auth_headers, "Theirs")
        response = client.post("/api/folders", headers=auth_headers, json={"name": "x", "parent_folder_id": theirs["id"]})
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_cannot_touch_someone_elses_folder(self, client, auth_headers, premium_auth_headers):
        theirs = create(client, premium_auth_headers, "Theirs")
        assert client.put(f"/api/folders/{theirs['id']}", headers=auth_headers, json={"name": "x"}).status_code == 404
        assert client.delete(f"/api/folders/{theirs['id']}", headers=auth_headers).status_code == 404


class TestDeleteFolder:

    def test_deleting_never_deletes_a_project(self, client, db, auth_headers, board):
        top = create(client, auth_headers, "Top")
        inner = create(client, auth_headers, "Inner", parent=top["id"])
        move(client, auth_headers, board.id, inner["id"])

        assert client.delete(f"/api/folders/{top['id']}", headers=auth_headers).status_code == status.HTTP_204_NO_CONTENT
        assert folder_names(client, auth_headers) == []
        db.expire_all()
        assert db.query(Storyboard).filter(Storyboard.id == board.id).one().folder_id is None
        assert db.query(ProjectFolder).count() == 0

    def test_other_folders_are_untouched(self, client, auth_headers):
        keep = create(client, auth_headers, "Keep")
        gone = create(client, auth_headers, "Gone")
        client.delete(f"/api/folders/{gone['id']}", headers=auth_headers)
        assert folder_names(client, auth_headers) == [keep["name"]]


class TestMoveProject:

    def test_owner_moves_a_project_into_a_folder_and_out(self, client, auth_headers, board):
        folder = create(client, auth_headers, "YouTube")
        assert move(client, auth_headers, board.id, folder["id"]).json()["folder_id"] == folder["id"]
        listed = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert listed[0]["folder_id"] == folder["id"]
        assert move(client, auth_headers, board.id, None).json()["folder_id"] is None

    def test_renaming_keeps_the_folder(self, client, auth_headers, board):
        folder = create(client, auth_headers, "YouTube")
        move(client, auth_headers, board.id, folder["id"])
        renamed = client.put(f"/api/storyboards/{board.id}", headers=auth_headers, json={"title": "New"}).json()
        assert renamed["folder_id"] == folder["id"]

    def test_cannot_move_into_someone_elses_folder(self, client, auth_headers, premium_auth_headers, board):
        theirs = create(client, premium_auth_headers, "Theirs")
        assert move(client, auth_headers, board.id, theirs["id"]).status_code == status.HTTP_404_NOT_FOUND

    def test_collaborators_cannot_move_and_never_see_the_owners_folder(
        self, client, db, auth_headers, premium_auth_headers, premium_user, test_user, board
    ):
        folder = create(client, auth_headers, "Private")
        move(client, auth_headers, board.id, folder["id"])
        db.add(StoryboardCollaborator(
            storyboard_id=board.id, user_id=premium_user.id, role=CollaborationRole.EDITOR, invited_by=test_user.id
        ))
        db.commit()

        listed = client.get("/api/storyboards", headers=premium_auth_headers).json()["storyboards"]
        assert [(s["title"], s["folder_id"]) for s in listed] == [("Robot build", None)]
        assert move(client, premium_auth_headers, board.id, None).status_code == status.HTTP_403_FORBIDDEN


class TestNewProjectInAFolder:
    """A project can start inside one of your own folders (issue #474)."""

    def test_a_new_project_starts_in_the_folder_given(self, client, auth_headers):
        folder = client.post("/api/folders", json={"name": "Rover"}, headers=auth_headers).json()
        created = client.post("/api/storyboards", json={"title": "Rover part 4", "folder_id": folder["id"]},
                              headers=auth_headers)
        assert created.status_code == 201
        assert created.json()["folder_id"] == folder["id"]

    def test_not_in_someone_elses_folder(self, client, auth_headers, premium_auth_headers):
        theirs = client.post("/api/folders", json={"name": "Theirs"}, headers=premium_auth_headers).json()
        created = client.post("/api/storyboards", json={"title": "Sneaky", "folder_id": theirs["id"]},
                              headers=auth_headers)
        assert created.status_code == 404


class TestOrderFolders:
    """Reordering by dragging: one parent's folders in the order given (issue #481)."""

    def order(self, client, headers, ids, parent=None):
        return client.put("/api/folders/order", headers=headers, json={"parent_folder_id": parent, "folder_ids": ids})

    def test_the_order_given_is_the_order_listed(self, client, auth_headers):
        a, b, c = (create(client, auth_headers, name) for name in "ABC")
        response = self.order(client, auth_headers, [c["id"], a["id"], b["id"]])
        assert [f["name"] for f in response.json()["folders"]] == ["C", "A", "B"]
        assert folder_names(client, auth_headers) == ["C", "A", "B"]

    def test_a_folder_from_elsewhere_moves_in(self, client, db, auth_headers, board):
        series = create(client, auth_headers, "Rover")
        season = create(client, auth_headers, "Season 1", parent=series["id"])
        other = create(client, auth_headers, "Extras")
        move(client, auth_headers, board.id, other["id"])
        self.order(client, auth_headers, [other["id"], season["id"]], parent=series["id"])
        rows = {f["name"]: f for f in client.get("/api/folders", headers=auth_headers).json()["folders"]}
        assert rows["Extras"]["parent_folder_id"] == series["id"]
        assert (rows["Extras"]["position"], rows["Season 1"]["position"]) == (0, 1)
        db.refresh(board)
        assert board.series == "Rover", "its projects joined the series"

    def test_not_into_itself(self, client, auth_headers):
        a = create(client, auth_headers, "A")
        inside = create(client, auth_headers, "Inside", parent=a["id"])
        response = self.order(client, auth_headers, [a["id"]], parent=inside["id"])
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_not_someone_elses(self, client, auth_headers, premium_auth_headers):
        theirs = create(client, premium_auth_headers, "Theirs")
        assert self.order(client, auth_headers, [theirs["id"]]).status_code == status.HTTP_404_NOT_FOUND
