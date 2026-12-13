"""
Scene migration service for converting flat card structures to hierarchical scenes/shots.
"""
import logging
import re
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models import Card, CardType

logger = logging.getLogger(__name__)

UNTITLED_SCENE_TITLE = "Untitled Scene"


def detect_scene_from_content(card: Card) -> bool:
    """
    Detect if a card should be treated as a scene based on its content.

    Args:
        card: Card to check

    Returns:
        True if card appears to be a scene header
    """
    # Already a scene type
    if card.card_type == CardType.SCENE:
        return True

    # Check title for ### prefix (markdown heading)
    if card.title and card.title.strip().startswith("###"):
        return True

    # Check markdown content for scene indicators
    if card.markdown_content:
        # Look for ### at the start of content
        if card.markdown_content.strip().startswith("###"):
            return True
        # Look for scene indicators like "INT." or "EXT."
        first_line = card.markdown_content.strip().split('\n')[0].upper()
        if first_line.startswith(("INT.", "EXT.", "INT/EXT.", "I/E.")):
            return True

    return False


def needs_migration(db: Session, storyboard_id: int) -> bool:
    """
    Check if a storyboard needs migration to hierarchical structure.

    A storyboard needs migration if it has:
    - Shot cards without a parent_card_id
    - Cards with ### in title that aren't type=scene

    Args:
        db: Database session
        storyboard_id: Storyboard to check

    Returns:
        True if migration is needed
    """
    # Check for orphan shots (shots without parent)
    orphan_shots = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SHOT,
        Card.parent_card_id.is_(None)
    ).count()

    if orphan_shots > 0:
        return True

    # Check for cards with ### in title that aren't scenes
    markdown_scenes = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type != CardType.SCENE,
        Card.title.like("###%")
    ).count()

    if markdown_scenes > 0:
        return True

    return False


def create_untitled_scene(db: Session, storyboard_id: int, position: int = 1) -> Card:
    """
    Create an "Untitled Scene" card to hold orphan shots.

    Args:
        db: Database session
        storyboard_id: Storyboard ID
        position: Position for the scene

    Returns:
        Created scene card
    """
    scene = Card(
        storyboard_id=storyboard_id,
        title=UNTITLED_SCENE_TITLE,
        card_type=CardType.SCENE,
        position=position,
        markdown_content=""
    )
    db.add(scene)
    db.flush()  # Get the ID without committing
    return scene


def lazy_migrate_to_hierarchy(db: Session, storyboard_id: int) -> Dict[str, Any]:
    """
    Perform lazy migration of cards to hierarchical structure.

    This function:
    1. Queries all cards ordered by position
    2. Identifies scene cards (### headings or card_type=SCENE)
    3. Groups subsequent shots under each scene
    4. Creates "Untitled Scene" for orphan shots at the start
    5. Updates parent_card_id and positions

    Args:
        db: Database session
        storyboard_id: Storyboard to migrate

    Returns:
        Dict with migration stats and hierarchical structure
    """
    logger.info(f"Starting lazy migration for storyboard {storyboard_id}")

    # Get all cards ordered by position
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()

    if not cards:
        return {"scenes": [], "total_scenes": 0, "total_shots": 0, "migrated": False}

    # Separate scenes and shots
    scenes: List[Card] = []
    orphan_shots: List[Card] = []
    scene_shots: Dict[int, List[Card]] = {}  # scene_id -> list of shots

    current_scene: Optional[Card] = None

    for card in cards:
        # Check if this card is/should be a scene
        if detect_scene_from_content(card):
            # Update card type if needed
            if card.card_type != CardType.SCENE:
                # Clean up title if it has ### prefix
                if card.title.strip().startswith("###"):
                    card.title = card.title.strip().lstrip("#").strip()
                card.card_type = CardType.SCENE
                card.parent_card_id = None

            scenes.append(card)
            current_scene = card
            scene_shots[card.id] = []
        else:
            # This is a shot or note
            if card.parent_card_id and card.parent_card_id in scene_shots:
                # Already has valid parent
                scene_shots[card.parent_card_id].append(card)
            elif current_scene:
                # Assign to current scene
                card.parent_card_id = current_scene.id
                scene_shots[current_scene.id].append(card)
            else:
                # Orphan shot - will need untitled scene
                orphan_shots.append(card)

    # Handle orphan shots by creating Untitled Scene
    if orphan_shots:
        # Create untitled scene at position 1
        untitled_scene = create_untitled_scene(db, storyboard_id, position=1)
        scenes.insert(0, untitled_scene)
        scene_shots[untitled_scene.id] = orphan_shots

        # Assign orphan shots to untitled scene
        for shot in orphan_shots:
            shot.parent_card_id = untitled_scene.id

    # Reorder scenes and their shots
    scene_position = 1
    total_shots = 0

    for scene in scenes:
        scene.position = scene_position
        scene_position += 1

        # Reorder shots within scene
        shots = scene_shots.get(scene.id, [])
        for shot_position, shot in enumerate(shots, start=1):
            shot.position = shot_position
            total_shots += 1

    db.commit()

    logger.info(f"Migration complete: {len(scenes)} scenes, {total_shots} shots")

    return {
        "scenes": scenes,
        "total_scenes": len(scenes),
        "total_shots": total_shots,
        "migrated": True
    }


def get_hierarchical_cards(db: Session, storyboard_id: int) -> Dict[str, Any]:
    """
    Get cards in hierarchical structure (scenes with shots).

    If the storyboard needs migration, performs lazy migration first.

    Args:
        db: Database session
        storyboard_id: Storyboard ID

    Returns:
        Hierarchical structure with scenes containing shots
    """
    # Check if migration is needed
    if needs_migration(db, storyboard_id):
        lazy_migrate_to_hierarchy(db, storyboard_id)

    # Query scenes ordered by position
    scenes = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE
    ).order_by(Card.position).all()

    # Build hierarchical structure
    result_scenes = []
    total_shots = 0

    for scene in scenes:
        # Get shots for this scene
        shots = db.query(Card).filter(
            Card.storyboard_id == storyboard_id,
            Card.parent_card_id == scene.id,
            Card.card_type.in_([CardType.SHOT, CardType.NOTE])
        ).order_by(Card.position).all()

        total_shots += len(shots)

        # Convert to dict for response
        scene_dict = {
            "id": scene.id,
            "storyboard_id": scene.storyboard_id,
            "card_type": scene.card_type.value,
            "title": scene.title,
            "position": scene.position,
            "markdown_content": scene.markdown_content,
            "duration": scene.duration,
            "camera_direction": scene.camera_direction,
            "dialogue": scene.dialogue,
            "placeholder_config": scene.placeholder_config,
            "picture_key": scene.picture_key,
            "picture_width": scene.picture_width,
            "picture_height": scene.picture_height,
            "created_at": scene.created_at,
            "updated_at": scene.updated_at,
            "shots": [
                {
                    "id": shot.id,
                    "storyboard_id": shot.storyboard_id,
                    "card_type": shot.card_type.value,
                    "title": shot.title,
                    "position": shot.position,
                    "markdown_content": shot.markdown_content,
                    "parent_card_id": shot.parent_card_id,
                    "duration": shot.duration,
                    "camera_direction": shot.camera_direction,
                    "dialogue": shot.dialogue,
                    "placeholder_config": shot.placeholder_config,
                    "shot_status": shot.shot_status or "planned",
                    "shoot_note": shot.shoot_note,
                    "colour": shot.colour,
                    "picture_key": shot.picture_key,
                    "picture_width": shot.picture_width,
                    "picture_height": shot.picture_height,
                    "created_at": shot.created_at,
                    "updated_at": shot.updated_at
                }
                for shot in shots
            ],
            "is_collapsed": False
        }
        result_scenes.append(scene_dict)

    return {
        "scenes": result_scenes,
        "total_scenes": len(scenes),
        "total_shots": total_shots
    }


def validate_parent_card(db: Session, storyboard_id: int, card_type: CardType, parent_card_id: Optional[int]) -> Optional[Card]:
    """
    Validate and return the parent card for a new card.

    Rules:
    - SCENE cards: parent_card_id must be None
    - SHOT cards: parent_card_id must reference a SCENE card
    - NOTE cards: parent_card_id is optional (can be at scene or shot level)

    Args:
        db: Database session
        storyboard_id: Storyboard ID
        card_type: Type of card being created
        parent_card_id: Proposed parent card ID

    Returns:
        Parent card if valid, None for scene cards

    Raises:
        ValueError: If validation fails
    """
    if card_type == CardType.SCENE:
        if parent_card_id is not None:
            raise ValueError("Scene cards cannot have a parent")
        return None

    if card_type == CardType.SHOT:
        if parent_card_id is None:
            raise ValueError("Shot cards must have a parent scene")

        parent = db.query(Card).filter(
            Card.id == parent_card_id,
            Card.storyboard_id == storyboard_id,
            Card.card_type == CardType.SCENE
        ).first()

        if not parent:
            raise ValueError("Parent card must be a valid scene in this storyboard")

        return parent

    # NOTE cards can have any parent or none
    if parent_card_id is not None:
        parent = db.query(Card).filter(
            Card.id == parent_card_id,
            Card.storyboard_id == storyboard_id
        ).first()

        if not parent:
            raise ValueError("Parent card not found in this storyboard")

        return parent

    return None


def get_or_create_default_scene(db: Session, storyboard_id: int) -> Card:
    """
    Get existing default scene or create one for orphan shots.

    Args:
        db: Database session
        storyboard_id: Storyboard ID

    Returns:
        Default scene card
    """
    # Check for existing untitled scene
    existing = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE,
        Card.title == UNTITLED_SCENE_TITLE
    ).first()

    if existing:
        return existing

    # Check for any scene
    any_scene = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE
    ).first()

    if any_scene:
        return any_scene

    # Create new untitled scene
    max_position = db.query(func.max(Card.position)).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE
    ).scalar() or 0

    scene = create_untitled_scene(db, storyboard_id, position=max_position + 1)
    db.commit()

    return scene


def move_shot_to_scene(
    db: Session,
    storyboard_id: int,
    shot_id: int,
    new_scene_id: int,
    new_position: Optional[int] = None
) -> Card:
    """
    Move a shot to a different scene.

    Args:
        db: Database session
        storyboard_id: Storyboard ID
        shot_id: Shot card ID
        new_scene_id: Target scene ID
        new_position: Optional position in new scene

    Returns:
        Updated shot card

    Raises:
        ValueError: If validation fails
    """
    # Get the shot
    shot = db.query(Card).filter(
        Card.id == shot_id,
        Card.storyboard_id == storyboard_id
    ).first()

    if not shot:
        raise ValueError("Shot not found")

    if shot.card_type == CardType.SCENE:
        raise ValueError("Cannot move a scene as a shot")

    # Validate new scene
    new_scene = db.query(Card).filter(
        Card.id == new_scene_id,
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE
    ).first()

    if not new_scene:
        raise ValueError("Target scene not found")

    old_scene_id = shot.parent_card_id

    # Update parent
    shot.parent_card_id = new_scene_id

    # Determine new position
    if new_position is not None:
        shot.position = new_position
    else:
        # Add to end of new scene
        max_pos = db.query(func.max(Card.position)).filter(
            Card.parent_card_id == new_scene_id
        ).scalar() or 0
        shot.position = max_pos + 1

    db.commit()
    db.refresh(shot)

    # Reorder old scene's shots if needed
    if old_scene_id:
        old_shots = db.query(Card).filter(
            Card.parent_card_id == old_scene_id
        ).order_by(Card.position).all()

        for idx, old_shot in enumerate(old_shots, start=1):
            old_shot.position = idx
        db.commit()

    return shot


def reorder_scenes(db: Session, storyboard_id: int, scene_order: List[int]) -> List[Card]:
    """
    Reorder scenes according to the provided order.

    Args:
        db: Database session
        storyboard_id: Storyboard ID
        scene_order: List of scene IDs in desired order

    Returns:
        List of reordered scenes

    Raises:
        ValueError: If validation fails
    """
    # Validate all scene IDs belong to this storyboard
    scenes = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.card_type == CardType.SCENE,
        Card.id.in_(scene_order)
    ).all()

    if len(scenes) != len(scene_order):
        raise ValueError("Invalid scene IDs in order list")

    # Create lookup
    scene_map = {s.id: s for s in scenes}

    # Update positions
    for position, scene_id in enumerate(scene_order, start=1):
        scene_map[scene_id].position = position

    db.commit()

    # Return in new order
    return [scene_map[sid] for sid in scene_order]
