"""
Tests for hierarchical scene/shot model.
"""
import pytest
from unittest.mock import MagicMock, patch
from sqlalchemy.orm import Session

from app.models import Card, CardType
from app.services.scene_migration import (
    detect_scene_from_content,
    needs_migration,
    lazy_migrate_to_hierarchy,
    get_hierarchical_cards,
    validate_parent_card,
    get_or_create_default_scene,
    move_shot_to_scene,
    reorder_scenes,
    UNTITLED_SCENE_TITLE
)


class TestDetectSceneFromContent:
    """Tests for scene detection from card content."""

    def test_scene_type_detected(self):
        """Cards with card_type=SCENE are detected as scenes."""
        card = MagicMock()
        card.card_type = CardType.SCENE
        card.title = "Some Scene"
        card.markdown_content = ""

        assert detect_scene_from_content(card) is True

    def test_markdown_heading_detected(self):
        """Cards with ### in title are detected as scenes."""
        card = MagicMock()
        card.card_type = CardType.SHOT
        card.title = "### INT. LIVING ROOM - DAY"
        card.markdown_content = ""

        assert detect_scene_from_content(card) is True

    def test_markdown_content_heading_detected(self):
        """Cards with ### at start of content are detected as scenes."""
        card = MagicMock()
        card.card_type = CardType.SHOT
        card.title = "Some Card"
        card.markdown_content = "### Scene description"

        assert detect_scene_from_content(card) is True

    def test_int_ext_detected(self):
        """Cards with INT./EXT. at start of content are detected as scenes."""
        card = MagicMock()
        card.card_type = CardType.SHOT
        card.title = "Scene"
        card.markdown_content = "INT. LIVING ROOM - DAY\nJohn enters the room."

        assert detect_scene_from_content(card) is True

    def test_shot_not_detected_as_scene(self):
        """Regular shot cards are not detected as scenes."""
        card = MagicMock()
        card.card_type = CardType.SHOT
        card.title = "WIDE SHOT"
        card.markdown_content = "Camera pans across the room."

        assert detect_scene_from_content(card) is False


class TestValidateParentCard:
    """Tests for parent card validation."""

    def test_scene_cannot_have_parent(self):
        """Scene cards cannot have a parent."""
        db = MagicMock(spec=Session)

        with pytest.raises(ValueError, match="Scene cards cannot have a parent"):
            validate_parent_card(db, 1, CardType.SCENE, 123)

    def test_scene_with_none_parent_valid(self):
        """Scene cards with None parent are valid."""
        db = MagicMock(spec=Session)

        result = validate_parent_card(db, 1, CardType.SCENE, None)
        assert result is None

    def test_shot_must_have_parent(self):
        """Shot cards must have a parent."""
        db = MagicMock(spec=Session)

        with pytest.raises(ValueError, match="Shot cards must have a parent scene"):
            validate_parent_card(db, 1, CardType.SHOT, None)

    def test_shot_parent_must_be_scene(self):
        """Shot cards must have a scene as parent."""
        db = MagicMock(spec=Session)
        db.query.return_value.filter.return_value.first.return_value = None

        with pytest.raises(ValueError, match="Parent card must be a valid scene"):
            validate_parent_card(db, 1, CardType.SHOT, 123)

    def test_shot_with_valid_scene_parent(self):
        """Shot cards with valid scene parent are accepted."""
        db = MagicMock(spec=Session)
        parent_scene = MagicMock()
        parent_scene.card_type = CardType.SCENE
        db.query.return_value.filter.return_value.first.return_value = parent_scene

        result = validate_parent_card(db, 1, CardType.SHOT, 123)
        assert result == parent_scene

    def test_note_with_no_parent_valid(self):
        """Note cards with no parent are valid."""
        db = MagicMock(spec=Session)

        result = validate_parent_card(db, 1, CardType.NOTE, None)
        assert result is None


class TestNeedsMigration:
    """Tests for migration detection."""

    def test_no_migration_needed_empty(self):
        """Empty storyboard doesn't need migration."""
        db = MagicMock(spec=Session)
        db.query.return_value.filter.return_value.count.return_value = 0

        assert needs_migration(db, 1) is False

    def test_migration_needed_orphan_shots(self):
        """Storyboard with orphan shots needs migration."""
        db = MagicMock(spec=Session)
        # First count call for orphan shots
        db.query.return_value.filter.return_value.count.side_effect = [1, 0]

        assert needs_migration(db, 1) is True

    def test_migration_needed_markdown_scenes(self):
        """Storyboard with ### titles that aren't scenes needs migration."""
        db = MagicMock(spec=Session)
        # First count call for orphan shots returns 0
        # Second count call for markdown scenes returns 1
        db.query.return_value.filter.return_value.count.side_effect = [0, 1]

        assert needs_migration(db, 1) is True


class TestGetOrCreateDefaultScene:
    """Tests for default scene creation."""

    def test_returns_existing_untitled_scene(self):
        """Returns existing untitled scene if present."""
        db = MagicMock(spec=Session)
        existing_scene = MagicMock()
        existing_scene.title = UNTITLED_SCENE_TITLE
        db.query.return_value.filter.return_value.first.return_value = existing_scene

        result = get_or_create_default_scene(db, 1)
        assert result == existing_scene

    def test_creates_untitled_scene_when_none_exists(self):
        """Creates untitled scene when no scenes exist."""
        db = MagicMock(spec=Session)
        # First query for untitled scene returns None
        # Second query for any scene returns None
        db.query.return_value.filter.return_value.first.side_effect = [None, None]
        # Max position query
        db.query.return_value.filter.return_value.scalar.return_value = 0

        result = get_or_create_default_scene(db, 1)

        # Verify add was called with a new card
        db.add.assert_called_once()
        db.commit.assert_called_once()


class TestMoveShot:
    """Tests for moving shots between scenes."""

    def test_move_shot_to_different_scene(self, db, test_user):
        """A shot moved without a position goes to the end of the new scene."""
        from app.models import Storyboard
        sb = Storyboard(user_id=test_user.id, title="Move")
        db.add(sb)
        db.commit()
        old = Card(storyboard_id=sb.id, title="Old", card_type=CardType.SCENE, position=1)
        new = Card(storyboard_id=sb.id, title="New", card_type=CardType.SCENE, position=2)
        db.add_all([old, new])
        db.commit()
        shot = Card(storyboard_id=sb.id, title="Moving", card_type=CardType.SHOT, parent_card_id=old.id, position=1)
        db.add(shot)
        db.add_all([Card(storyboard_id=sb.id, title=f"S{i}", card_type=CardType.SHOT,
                         parent_card_id=new.id, position=i) for i in range(1, 4)])
        db.commit()

        move_shot_to_scene(db, sb.id, shot.id, new.id, None)

        assert shot.parent_card_id == new.id
        assert shot.position == 4  # Max + 1

    def test_cannot_move_scene_as_shot(self):
        """Scene cards cannot be moved as shots."""
        db = MagicMock(spec=Session)

        scene = MagicMock()
        scene.card_type = CardType.SCENE
        db.query.return_value.filter.return_value.first.return_value = scene

        with pytest.raises(ValueError, match="Cannot move a scene as a shot"):
            move_shot_to_scene(db, 1, 1, 20, None)


class TestReorderScenes:
    """Tests for scene reordering."""

    def test_reorder_scenes_updates_positions(self):
        """Reordering scenes updates their positions."""
        db = MagicMock(spec=Session)

        scene1 = MagicMock()
        scene1.id = 1
        scene1.position = 1

        scene2 = MagicMock()
        scene2.id = 2
        scene2.position = 2

        scene3 = MagicMock()
        scene3.id = 3
        scene3.position = 3

        db.query.return_value.filter.return_value.all.return_value = [scene1, scene2, scene3]

        # Reverse order
        result = reorder_scenes(db, 1, [3, 2, 1])

        assert scene3.position == 1
        assert scene2.position == 2
        assert scene1.position == 3

    def test_reorder_invalid_ids_raises(self):
        """Reordering with invalid scene IDs raises error."""
        db = MagicMock(spec=Session)

        scene1 = MagicMock()
        scene1.id = 1

        db.query.return_value.filter.return_value.all.return_value = [scene1]

        with pytest.raises(ValueError, match="Invalid scene IDs"):
            reorder_scenes(db, 1, [1, 2, 3])  # 2 and 3 don't exist
