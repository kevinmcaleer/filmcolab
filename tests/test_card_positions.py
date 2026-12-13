"""
Card positions are scene-scoped (issue #59): scenes are numbered 1..N among
scenes, and each scene's shots and notes 1..N within it. Every write path must
keep every group 1..N.
"""
from collections import defaultdict

import pytest
from fastapi import status

from app.models import Card, CardType, Storyboard


def assert_scene_scoped(db, storyboard_id):
    """Scenes are 1..N, and the children of every parent are 1..N."""
    db.expire_all()
    cards = db.query(Card).filter(Card.storyboard_id == storyboard_id).all()
    groups = defaultdict(list)
    for card in cards:
        key = "scenes" if card.card_type == CardType.SCENE else card.parent_card_id
        groups[key].append(card.position)
    for key, positions in groups.items():
        assert sorted(positions) == list(range(1, len(positions) + 1)), (key, positions)


def titles_in(db, parent_id):
    db.expire_all()
    return [c.title for c in db.query(Card).filter(Card.parent_card_id == parent_id).order_by(Card.position)]


def scene_titles(db, storyboard_id):
    db.expire_all()
    return [c.title for c in db.query(Card).filter(
        Card.storyboard_id == storyboard_id, Card.card_type == CardType.SCENE
    ).order_by(Card.position)]


@pytest.fixture
def board(db, test_user):
    """Three scenes (A, B, C) of three shots each (A1..A3, ...)."""
    sb = Storyboard(user_id=test_user.id, title="Positions")
    db.add(sb)
    db.commit()
    scenes = {}
    for number, name in enumerate("ABC", start=1):
        scene = Card(storyboard_id=sb.id, title=name, card_type=CardType.SCENE, position=number)
        db.add(scene)
        db.commit()
        scenes[name] = scene
        for shot in range(1, 4):
            db.add(Card(storyboard_id=sb.id, title=f"{name}{shot}", card_type=CardType.SHOT,
                        parent_card_id=scene.id, position=shot))
    db.commit()
    shots = {c.title: c for c in db.query(Card).filter(Card.card_type == CardType.SHOT)}
    return sb, scenes, shots


def url(sb, path=""):
    return f"/api/storyboards/{sb.id}/cards{path}"


class TestDelete:
    def test_deleting_a_shot_renumbers_only_its_scene(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.delete(url(sb, f"/{shots['B2'].id}"), headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert_scene_scoped(db, sb.id)
        assert titles_in(db, scenes["B"].id) == ["B1", "B3"]
        db.expire_all()
        assert [c.position for c in db.query(Card).filter(
            Card.parent_card_id == scenes["C"].id).order_by(Card.position)] == [1, 2, 3]

    def test_deleting_a_scene_renumbers_scenes(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        client.delete(url(sb, f"/{scenes['A'].id}"), headers=auth_headers)
        assert_scene_scoped(db, sb.id)
        assert scene_titles(db, sb.id) == ["B", "C"]


class TestReorder:
    def test_shot_moves_within_its_scene(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.put(url(sb, f"/{shots['B3'].id}/reorder"), headers=auth_headers,
                              json={"new_position": 1})
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["position"] == 1
        assert titles_in(db, scenes["B"].id) == ["B3", "B1", "B2"]
        assert titles_in(db, scenes["A"].id) == ["A1", "A2", "A3"]
        assert_scene_scoped(db, sb.id)

    def test_shot_moves_down(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        client.put(url(sb, f"/{shots['C1'].id}/reorder"), headers=auth_headers, json={"new_position": 3})
        assert titles_in(db, scenes["C"].id) == ["C2", "C3", "C1"]
        assert_scene_scoped(db, sb.id)

    def test_position_is_checked_against_the_scene(self, client, auth_headers, db, board):
        sb, _, shots = board
        # 12 cards in the storyboard, but only 3 shots in the scene
        response = client.put(url(sb, f"/{shots['A1'].id}/reorder"), headers=auth_headers,
                              json={"new_position": 4})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert_scene_scoped(db, sb.id)

    def test_scene_moves_among_scenes(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        client.put(url(sb, f"/{scenes['C'].id}/reorder"), headers=auth_headers, json={"new_position": 1})
        assert scene_titles(db, sb.id) == ["C", "A", "B"]
        assert titles_in(db, scenes["C"].id) == ["C1", "C2", "C3"]
        assert_scene_scoped(db, sb.id)

    def test_scenes_reorder_with_a_partial_list(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        response = client.put(f"/api/storyboards/{sb.id}/scenes/reorder", headers=auth_headers,
                              json={"scene_order": [scenes["C"].id]})
        assert response.status_code == status.HTTP_200_OK
        assert scene_titles(db, sb.id) == ["C", "A", "B"]
        assert_scene_scoped(db, sb.id)


class TestCreate:
    def test_shot_at_a_position_shifts_its_scene_only(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        response = client.post(url(sb), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "parent_card_id": scenes["B"].id, "position": 2})
        assert response.json()["position"] == 2
        assert titles_in(db, scenes["B"].id) == ["B1", "New", "B2", "B3"]
        assert_scene_scoped(db, sb.id)

    def test_position_past_the_end_goes_last(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        response = client.post(url(sb), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "parent_card_id": scenes["A"].id, "position": 40})
        assert response.json()["position"] == 4
        assert_scene_scoped(db, sb.id)

    def test_scene_at_a_position(self, client, auth_headers, db, board):
        sb, _, _ = board
        client.post(url(sb), headers=auth_headers, json={"title": "New", "card_type": "scene", "position": 1})
        assert scene_titles(db, sb.id) == ["New", "A", "B", "C"]
        assert_scene_scoped(db, sb.id)


class TestInsert:
    def test_shot_after_a_shot_stays_in_that_scene(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "insert_after_card_id": shots["B1"].id})
        assert response.status_code == status.HTTP_201_CREATED
        assert response.json()["parent_card_id"] == scenes["B"].id
        assert titles_in(db, scenes["B"].id) == ["B1", "New", "B2", "B3"]
        assert titles_in(db, scenes["C"].id) == ["C1", "C2", "C3"]
        assert_scene_scoped(db, sb.id)

    def test_shot_after_a_scene_goes_first_in_it(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "insert_after_card_id": scenes["C"].id})
        assert titles_in(db, scenes["C"].id) == ["New", "C1", "C2", "C3"]
        assert_scene_scoped(db, sb.id)

    def test_scene_after_a_shot_goes_after_its_scene(self, client, auth_headers, db, board):
        sb, _, shots = board
        client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "scene", "insert_after_card_id": shots["A2"].id})
        assert scene_titles(db, sb.id) == ["A", "New", "B", "C"]
        assert_scene_scoped(db, sb.id)

    def test_scene_after_a_scene(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "scene", "insert_after_card_id": scenes["B"].id})
        assert scene_titles(db, sb.id) == ["A", "B", "New", "C"]
        assert_scene_scoped(db, sb.id)

    def test_shot_into_another_scene_goes_last(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "parent_card_id": scenes["C"].id,
            "insert_after_card_id": shots["A1"].id})
        assert response.json()["position"] == 4
        assert_scene_scoped(db, sb.id)

    def test_parent_must_be_a_scene(self, client, auth_headers, db, board):
        sb, _, shots = board
        response = client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "parent_card_id": shots["A1"].id,
            "insert_after_card_id": shots["A1"].id})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_parent_must_be_in_this_storyboard(self, client, auth_headers, db, board, test_user):
        sb, _, shots = board
        other = Storyboard(user_id=test_user.id, title="Other")
        db.add(other)
        db.commit()
        foreign = Card(storyboard_id=other.id, title="X", card_type=CardType.SCENE, position=1)
        db.add(foreign)
        db.commit()
        response = client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "shot", "parent_card_id": foreign.id,
            "insert_after_card_id": shots["A1"].id})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_scene_cannot_have_a_parent(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        response = client.post(url(sb, "/insert"), headers=auth_headers, json={
            "title": "New", "card_type": "scene", "parent_card_id": scenes["A"].id,
            "insert_after_card_id": scenes["A"].id})
        assert response.status_code == status.HTTP_400_BAD_REQUEST


class TestMove:
    def test_target_scene_makes_room(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.post(url(sb, f"/{shots['A1'].id}/move"), headers=auth_headers,
                               json={"new_parent_card_id": scenes["B"].id, "new_position": 2})
        assert response.status_code == status.HTTP_200_OK
        assert titles_in(db, scenes["B"].id) == ["B1", "A1", "B2", "B3"]
        assert titles_in(db, scenes["A"].id) == ["A2", "A3"]
        assert_scene_scoped(db, sb.id)

    def test_move_within_the_same_scene(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        client.post(url(sb, f"/{shots['A3'].id}/move"), headers=auth_headers,
                    json={"new_parent_card_id": scenes["A"].id, "new_position": 1})
        assert titles_in(db, scenes["A"].id) == ["A3", "A1", "A2"]
        assert_scene_scoped(db, sb.id)

    def test_position_past_the_end_goes_last(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.post(url(sb, f"/{shots['A1'].id}/move"), headers=auth_headers,
                               json={"new_parent_card_id": scenes["C"].id, "new_position": 9})
        assert response.json()["position"] == 4
        assert_scene_scoped(db, sb.id)

    def test_position_below_one_is_refused(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = client.post(url(sb, f"/{shots['A1'].id}/move"), headers=auth_headers,
                               json={"new_parent_card_id": scenes["C"].id, "new_position": 0})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert_scene_scoped(db, sb.id)


class TestUpdateParentAndType:
    def put(self, client, auth_headers, sb, card, **fields):
        return client.put(url(sb, f"/{card.id}"), headers=auth_headers, json=fields)

    def test_new_parent_puts_the_shot_last_there(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = self.put(client, auth_headers, sb, shots["A1"], parent_card_id=scenes["C"].id)
        assert response.status_code == status.HTTP_200_OK
        assert titles_in(db, scenes["C"].id) == ["C1", "C2", "C3", "A1"]
        assert titles_in(db, scenes["A"].id) == ["A2", "A3"]
        assert_scene_scoped(db, sb.id)

    def test_parent_in_another_storyboard_is_refused(self, client, auth_headers, db, board, test_user):
        sb, _, shots = board
        other = Storyboard(user_id=test_user.id, title="Other")
        db.add(other)
        db.commit()
        foreign = Card(storyboard_id=other.id, title="X", card_type=CardType.SCENE, position=1)
        db.add(foreign)
        db.commit()
        response = self.put(client, auth_headers, sb, shots["A1"], parent_card_id=foreign.id)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        db.expire_all()
        assert shots["A1"].parent_card_id != foreign.id

    def test_shot_parent_must_be_a_scene(self, client, auth_headers, db, board):
        sb, _, shots = board
        response = self.put(client, auth_headers, sb, shots["A1"], parent_card_id=shots["B1"].id)
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_scene_with_shots_cannot_become_a_shot(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        response = self.put(client, auth_headers, sb, scenes["A"], card_type="shot",
                            parent_card_id=scenes["B"].id)
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        db.expire_all()
        assert scenes["A"].card_type == CardType.SCENE

    def test_empty_scene_can_become_a_shot(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        empty = Card(storyboard_id=sb.id, title="Empty", card_type=CardType.SCENE, position=4)
        db.add(empty)
        db.commit()
        response = self.put(client, auth_headers, sb, empty, card_type="shot", parent_card_id=scenes["A"].id)
        assert response.status_code == status.HTTP_200_OK
        assert titles_in(db, scenes["A"].id) == ["A1", "A2", "A3", "Empty"]
        assert_scene_scoped(db, sb.id)

    def test_shot_without_a_parent_is_refused(self, client, auth_headers, db, board):
        sb, scenes, _ = board
        empty = Card(storyboard_id=sb.id, title="Empty", card_type=CardType.SCENE, position=4)
        db.add(empty)
        db.commit()
        response = self.put(client, auth_headers, sb, empty, card_type="shot")
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_shot_can_become_a_scene(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = self.put(client, auth_headers, sb, shots["A2"], card_type="scene")
        assert response.status_code == status.HTTP_200_OK
        db.expire_all()
        assert shots["A2"].parent_card_id is None
        assert scene_titles(db, sb.id) == ["A", "B", "C", "A2"]
        assert titles_in(db, scenes["A"].id) == ["A1", "A3"]
        assert_scene_scoped(db, sb.id)

    def test_card_cannot_be_inside_itself(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        note = Card(storyboard_id=sb.id, title="N1", card_type=CardType.NOTE,
                    parent_card_id=shots["A1"].id, position=1)
        db.add(note)
        db.commit()
        child = Card(storyboard_id=sb.id, title="N2", card_type=CardType.NOTE, parent_card_id=note.id, position=1)
        db.add(child)
        db.commit()
        assert self.put(client, auth_headers, sb, note, parent_card_id=note.id).status_code == 400
        assert self.put(client, auth_headers, sb, note, parent_card_id=child.id).status_code == 400

    def test_unchanged_place_keeps_the_position(self, client, auth_headers, db, board):
        sb, scenes, shots = board
        response = self.put(client, auth_headers, sb, shots["B2"], card_type="shot",
                            parent_card_id=scenes["B"].id, title="Renamed")
        assert response.status_code == status.HTTP_200_OK
        assert titles_in(db, scenes["B"].id) == ["B1", "Renamed", "B3"]
