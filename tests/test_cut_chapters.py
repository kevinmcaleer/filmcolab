"""
A project's scenes as chapters on a cut (issue #250).
"""
import pytest

from app.models import Card, CardType, CollaborationRole, CutSceneMarker, Storyboard, StoryboardCollaborator
from app.services.cut_chapters import cut_chapters, scene_seconds
from tests.conftest import make_ready_cut


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


def add_card(db, board, title, position, card_type=CardType.SCENE, duration=None, parent=None):
    card = Card(storyboard_id=board.id, title=title, position=position, card_type=card_type,
                duration=duration, parent_card_id=parent.id if parent else None)
    db.add(card)
    db.commit()
    db.refresh(card)
    return card


@pytest.fixture
def scenes(db, board):
    """Three scenes planned at 10, 5 and 5 seconds: the first from its shots."""
    intro = add_card(db, board, "Intro", 0, duration=4)
    add_card(db, board, "Wide", 1, CardType.SHOT, duration=6, parent=intro)
    add_card(db, board, "Close", 2, CardType.SHOT, duration=4, parent=intro)
    build = add_card(db, board, "Build", 3, duration=5)
    outro = add_card(db, board, "Outro", 4)
    return intro, build, outro


@pytest.fixture
def cut(db, board):
    return make_ready_cut(db, board.id, frames=400)


def url(cut, card=None):
    return f"/api/cuts/{cut.id}/chapters" + (f"/{card.id}" if card else "")


class TestEstimates:
    def test_scene_seconds_is_its_own_length_or_its_shots_whichever_is_longer(self):
        scene = Card(duration=4)
        assert scene_seconds(scene, [Card(duration=6), Card(duration=None)]) == 9
        assert scene_seconds(Card(duration=None), []) == 5
        assert scene_seconds(Card(duration=20), [Card(duration=3)]) == 20

    def test_scenes_spread_over_the_cut_by_their_planned_lengths(self, client, auth_headers, cut, scenes):
        response = client.get(url(cut), headers=auth_headers)
        assert response.status_code == 200
        chapters = response.json()
        assert [c["title"] for c in chapters] == ["Intro", "Build", "Outro"]
        # 20 planned seconds over 400 frames: 10s, 5s, 5s
        assert [(c["start_frame"], c["end_frame"]) for c in chapters] == [(0, 199), (200, 299), (300, 399)]
        assert [c["colour"] for c in chapters] == [1, 2, 3]
        assert not any(c["placed"] for c in chapters)

    def test_no_scenes_no_chapters(self, client, auth_headers, cut):
        assert client.get(url(cut), headers=auth_headers).json() == []

    def test_scenes_from_another_project_are_left_out(self, client, db, auth_headers, test_user, cut, scenes):
        other = Storyboard(user_id=test_user.id, title="Other")
        db.add(other)
        db.commit()
        add_card(db, other, "Elsewhere", 0)
        assert "Elsewhere" not in [c["title"] for c in client.get(url(cut), headers=auth_headers).json()]


class TestPlacing:
    def test_editor_places_a_scene_and_the_one_before_ends_there(self, client, db, auth_headers, cut, scenes):
        intro, build, outro = scenes
        response = client.put(url(cut, build), json={"start_frame": 150}, headers=auth_headers)
        assert response.status_code == 200
        chapters = {c["title"]: c for c in response.json()}
        assert chapters["Intro"]["end_frame"] == 149
        assert chapters["Build"] == {**chapters["Build"], "start_frame": 150, "end_frame": 299, "placed": True}
        assert db.query(CutSceneMarker).count() == 1

        # Placing again moves the same marker
        client.put(url(cut, build), json={"start_frame": 120}, headers=auth_headers)
        assert db.query(CutSceneMarker).one().start_frame == 120

    def test_placed_scenes_sort_by_where_they_start(self, client, auth_headers, cut, scenes):
        intro, build, outro = scenes
        chapters = client.put(url(cut, outro), json={"start_frame": 40}, headers=auth_headers).json()
        assert [c["title"] for c in chapters] == ["Intro", "Outro", "Build"]
        assert [(c["start_frame"], c["end_frame"]) for c in chapters] == [(0, 39), (40, 199), (200, 399)]

    def test_two_scenes_at_one_frame_keep_storyboard_order(self, client, auth_headers, cut, scenes):
        intro, build, outro = scenes
        chapters = client.put(url(cut, outro), json={"start_frame": 0}, headers=auth_headers).json()
        assert [c["title"] for c in chapters][:2] == ["Intro", "Outro"]
        assert chapters[0]["end_frame"] == 0

    def test_reset_goes_back_to_the_estimate(self, client, db, auth_headers, cut, scenes):
        intro, build, outro = scenes
        client.put(url(cut, build), json={"start_frame": 150}, headers=auth_headers)
        response = client.delete(url(cut, build), headers=auth_headers)
        assert response.status_code == 200
        build_chapter = next(c for c in response.json() if c["title"] == "Build")
        assert (build_chapter["start_frame"], build_chapter["placed"]) == (200, False)
        assert db.query(CutSceneMarker).count() == 0
        # Resetting a scene that was never placed is fine
        assert client.delete(url(cut, build), headers=auth_headers).status_code == 200

    def test_past_the_end_is_refused(self, client, auth_headers, cut, scenes):
        response = client.put(url(cut, scenes[1]), json={"start_frame": 400}, headers=auth_headers)
        assert response.status_code == 400
        assert client.put(url(cut, scenes[1]), json={"start_frame": -1}, headers=auth_headers).status_code == 422

    def test_shots_and_other_projects_scenes_are_not_found(self, client, db, auth_headers, test_user, board, cut, scenes):
        shot = db.query(Card).filter(Card.card_type == CardType.SHOT).first()
        assert client.put(url(cut, shot), json={"start_frame": 1}, headers=auth_headers).status_code == 404
        other = Storyboard(user_id=test_user.id, title="Other")
        db.add(other)
        db.commit()
        stranger = add_card(db, other, "Elsewhere", 0)
        assert client.put(url(cut, stranger), json={"start_frame": 1}, headers=auth_headers).status_code == 404

    def test_markers_go_with_the_scene(self, client, db, auth_headers, cut, scenes):
        client.put(url(cut, scenes[2]), json={"start_frame": 10}, headers=auth_headers)
        db.delete(db.get(CutSceneMarker, db.query(CutSceneMarker).one().id))
        db.commit()
        db.refresh(cut)
        assert all(not c.placed for c in cut_chapters(db, cut))


class TestAccess:
    @pytest.fixture
    def shared(self, db, premium_user, test_user):
        """A project of premium_user's that test_user can see as a viewer."""
        storyboard = Storyboard(user_id=premium_user.id, title="Theirs")
        db.add(storyboard)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=test_user.id, role=CollaborationRole.VIEWER))
        db.commit()
        scene = add_card(db, storyboard, "Only scene", 0)
        return make_ready_cut(db, storyboard.id), scene

    def test_viewers_see_chapters_but_cannot_move_them(self, client, auth_headers, shared):
        cut, scene = shared
        assert [c["title"] for c in client.get(url(cut), headers=auth_headers).json()] == ["Only scene"]
        assert client.put(url(cut, scene), json={"start_frame": 5}, headers=auth_headers).status_code == 403
        assert client.delete(url(cut, scene), headers=auth_headers).status_code == 403

    def test_editors_can_move_them(self, client, db, auth_headers, test_user, shared):
        cut, scene = shared
        collaborator = db.query(StoryboardCollaborator).filter_by(user_id=test_user.id).one()
        collaborator.role = CollaborationRole.EDITOR
        db.commit()
        assert client.put(url(cut, scene), json={"start_frame": 5}, headers=auth_headers).status_code == 200

    def test_outsiders_and_guests_get_nothing(self, client, pro_auth_headers, cut, scenes):
        assert client.get(url(cut), headers=pro_auth_headers).status_code == 403
        assert client.get(url(cut)).status_code == 401
