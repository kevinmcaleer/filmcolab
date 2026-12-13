"""
Card API endpoints.
"""
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models import (
    get_db, User, Account, AccountType, Storyboard, Card, CardType, CardImage
)
from app.api.card_schemas import (
    CardCreate, CardUpdate, CardResponse, CardListResponse,
    CardReorder, CardInsert, CardImageCreate, CardImageResponse,
    HierarchicalCardsResponse, CardMoveRequest, ScenesReorderRequest
)
from app.api.dependencies import get_current_user, get_teleprompter_reader
from app.services.websocket_manager import manager as ws_manager
from app.services.placeholder_layers import card_placeholder
from app.services.scene_migration import (
    get_hierarchical_cards,
    validate_parent_card,
    get_or_create_default_scene,
    move_shot_to_scene,
    reorder_scenes,
    place_among_siblings,
    renumber_siblings,
    sibling_count,
)
from app.services.script_sync import merge_card_changes
from app.services.card_order import ordered_cards
from config.settings import settings

logger = logging.getLogger(__name__)


def dump_placeholder_config(config):
    """A card's thumbnail as stored in cards.placeholder_config (None stays None)."""
    if config is None:
        return None
    data = config.model_dump(exclude={"layers"})
    layers = getattr(config, "layers", None)
    if layers is not None:
        data["layers"] = [layer.model_dump(exclude_none=True) for layer in layers]
    return data

router = APIRouter(prefix="/storyboards/{storyboard_id}/cards", tags=["cards"])


async def check_card_limit(storyboard: Storyboard, user: User, db: Session) -> None:
    """
    Check if storyboard has reached its card limit based on account type.
    
    Args:
        storyboard: Storyboard
        user: Current user
        db: Database session
        
    Raises:
        HTTPException: If card limit reached
    """
    account = db.query(Account).filter(Account.user_id == user.id).first()
    if not account:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No account found"
        )
    
    # Count cards in storyboard
    card_count = db.query(func.count(Card.id)).filter(
        Card.storyboard_id == storyboard.id
    ).scalar()
    
    # Check limits
    if account.account_type == AccountType.FREE:
        if card_count >= settings.FREE_CARD_LIMIT:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Free account limited to {settings.FREE_CARD_LIMIT} cards per storyboard. Upgrade to add more."
            )
    elif account.account_type == AccountType.PREMIUM:
        if card_count >= settings.PREMIUM_CARD_LIMIT:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Premium account limited to {settings.PREMIUM_CARD_LIMIT} cards. Upgrade to Pro for unlimited."
            )
    # Pro account has unlimited cards


async def get_storyboard_with_access(
    storyboard_id: int,
    user: User,
    db: Session,
    require_editor: bool = False
) -> Storyboard:
    """Get storyboard if user has access (edit access if require_editor)."""
    from app.api.storyboards import get_user_storyboard
    return await get_user_storyboard(storyboard_id, user, db, require_editor=require_editor)


def resolve_parent(db: Session, storyboard_id: int, card_type: CardType, parent_card_id) -> int:
    """
    The parent a new card gets, checked against the hierarchy rules. A shot
    with no scene goes into the default scene.
    """
    try:
        validate_parent_card(db, storyboard_id, card_type, parent_card_id)
    except ValueError as e:
        if card_type == CardType.SHOT and parent_card_id is None:
            return get_or_create_default_scene(db, storyboard_id).id
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return parent_card_id


@router.post("", response_model=CardResponse, status_code=status.HTTP_201_CREATED)
async def create_card(
    storyboard_id: int,
    card_data: CardCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Create a new card in a storyboard.

    Card hierarchy rules:
    - SCENE cards: parent_card_id must be None
    - SHOT cards: parent_card_id must reference a SCENE card (auto-creates if missing)
    - NOTE cards: parent_card_id is optional

    Args:
        storyboard_id: Storyboard ID
        card_data: Card creation data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Created card
    """
    storyboard = await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    await check_card_limit(storyboard, current_user, db)

    card_type = CardType(card_data.card_type)
    parent_card_id = resolve_parent(db, storyboard_id, card_type, card_data.parent_card_id)

    # Create card
    card = Card(
        storyboard_id=storyboard_id,
        title=card_data.title,
        markdown_content=card_data.markdown_content,
        card_type=card_type,
        parent_card_id=parent_card_id,
        duration=card_data.duration,
        camera_direction=card_data.camera_direction,
        dialogue=card_data.dialogue,
        placeholder_config=dump_placeholder_config(card_data.placeholder_config),
        colour=card_data.colour
    )
    # Among scenes for a scene, within its parent for a shot or note
    place_among_siblings(db, card, card_data.position)
    db.add(card)
    db.commit()
    db.refresh(card)

    logger.info(f"Card created: {card.id} in storyboard {storyboard_id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_created(
        storyboard_id,
        {
            "id": card.id,
            "title": card.title,
            "markdown_content": card.markdown_content,
            "card_type": card.card_type.value,
            "position": card.position,
            "duration": card.duration,
            "camera_direction": card.camera_direction,
            "placeholder_config": card.placeholder_config
        },
        current_user.id
    )

    return card


def insert_position(db: Session, after_card: Card, card: Card):
    """
    Where an inserted card goes in its own group: just after after_card when
    they share a group, first when after_card is its scene, after the scene a
    shot is in when a scene is inserted after that shot, otherwise the end.
    """
    def group(c):
        return (c.card_type == CardType.SCENE, None if c.card_type == CardType.SCENE else c.parent_card_id)

    if group(after_card) == group(card):
        return after_card.position + 1
    if after_card.id == card.parent_card_id:
        return 1
    if card.card_type == CardType.SCENE and after_card.parent_card_id is not None:
        scene = db.query(Card).filter(Card.id == after_card.parent_card_id).first()
        if scene is not None and scene.card_type == CardType.SCENE:
            return scene.position + 1
    return None


@router.post("/insert", response_model=CardResponse, status_code=status.HTTP_201_CREATED)
async def insert_card(
    storyboard_id: int,
    card_data: CardInsert,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Insert a card after a specific card.
    
    Args:
        storyboard_id: Storyboard ID
        card_data: Card insert data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Created card
    """
    storyboard = await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    await check_card_limit(storyboard, current_user, db)
    
    # Find the card to insert after
    after_card = db.query(Card).filter(
        Card.id == card_data.insert_after_card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not after_card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card to insert after not found"
        )
    
    card_type = CardType(card_data.card_type)
    parent_card_id = card_data.parent_card_id
    if parent_card_id is None and card_type != CardType.SCENE:
        # Beside a shot, or first in a scene
        parent_card_id = after_card.id if after_card.card_type == CardType.SCENE else after_card.parent_card_id
    parent_card_id = resolve_parent(db, storyboard_id, card_type, parent_card_id)

    card = Card(
        storyboard_id=storyboard_id,
        title=card_data.title,
        markdown_content=card_data.markdown_content,
        card_type=card_type,
        parent_card_id=parent_card_id,
        duration=card_data.duration,
        camera_direction=card_data.camera_direction,
        dialogue=card_data.dialogue,
        placeholder_config=dump_placeholder_config(card_data.placeholder_config)
    )
    place_among_siblings(db, card, insert_position(db, after_card, card))
    db.add(card)
    db.commit()
    db.refresh(card)

    logger.info(f"Card inserted: {card.id} after card {after_card.id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_created(
        storyboard_id,
        {
            "id": card.id,
            "title": card.title,
            "markdown_content": card.markdown_content,
            "card_type": card.card_type.value,
            "position": card.position,
            "duration": card.duration,
            "camera_direction": card.camera_direction,
            "placeholder_config": card.placeholder_config
        },
        current_user.id
    )

    return card


@router.get("", response_model=CardListResponse)
async def list_cards(
    storyboard_id: int,
    page: int = Query(1, ge=1),
    page_size: Optional[int] = Query(None, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List all cards in a storyboard as a flat list in story order: each scene,
    then its shots and notes (issue #58).

    With page_size (1 to 100) it returns that page of the list; without it,
    every card, as before (issue #72). For the hierarchical view, use
    GET /storyboards/{id}/cards/hierarchy.
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    cards = ordered_cards(db, storyboard_id)
    total = len(cards)
    if page_size:
        start = (page - 1) * page_size
        cards = cards[start:start + page_size]

    return {"cards": cards, "total": total, "page": page if page_size else 1, "page_size": page_size}


@router.get("/hierarchy", response_model=HierarchicalCardsResponse)
async def list_cards_hierarchical(
    storyboard_id: int,
    current_user: User = Depends(get_teleprompter_reader),
    db: Session = Depends(get_db)
):
    """
    List cards in hierarchical structure (scenes containing shots).

    Performs lazy migration if needed to convert flat cards to hierarchy.

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        Hierarchical structure with scenes and their shots
    """
    storyboard = await get_storyboard_with_access(storyboard_id, current_user, db)

    result = get_hierarchical_cards(db, storyboard_id)
    result["words_per_minute"] = current_user.words_per_minute or storyboard.words_per_minute
    return result


@router.get("/{card_id}", response_model=CardResponse)
async def get_card(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get a specific card.
    
    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Card
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)
    
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )
    
    return card


def check_new_place(db: Session, card: Card, card_type: CardType, parent_card_id) -> None:
    """
    Refuse a type or parent change that breaks the hierarchy: the parent must
    pass the create rules, must not be the card or one of its own children, and
    a scene with shots can't stop being a scene (they would be left without one).
    """
    if card.card_type == CardType.SCENE and card_type != CardType.SCENE and card.child_cards:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A scene with shots can't change type. Move or delete its shots first."
        )
    try:
        validate_parent_card(db, card.storyboard_id, card_type, parent_card_id)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    ancestor_id = parent_card_id
    while ancestor_id is not None:
        if ancestor_id == card.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A card can't be inside itself"
            )
        ancestor_id = db.query(Card.parent_card_id).filter(Card.id == ancestor_id).scalar()


def move_to_new_group(db: Session, card: Card, card_update: CardUpdate) -> None:
    """
    Apply a type or parent change from PUT /cards/{id}. The card goes to the
    end of its new group and the group it left is renumbered.
    """
    card_type = CardType(card_update.card_type) if card_update.card_type is not None else card.card_type
    if card_update.parent_card_id is not None:
        parent_card_id = card_update.parent_card_id
    elif card_type == CardType.SCENE:
        parent_card_id = None  # A scene sits at the top
    else:
        parent_card_id = card.parent_card_id
    if (card_type, parent_card_id) == (card.card_type, card.parent_card_id):
        return

    check_new_place(db, card, card_type, parent_card_id)
    old_type, old_parent = card.card_type, card.parent_card_id
    card.card_type, card.parent_card_id = card_type, parent_card_id
    place_among_siblings(db, card)
    renumber_siblings(db, card.storyboard_id, old_type, old_parent)


@router.put("/{card_id}", response_model=CardResponse)
async def update_card(
    storyboard_id: int,
    card_id: int,
    card_update: CardUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update a card.
    
    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        card_update: Update data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Updated card
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )
    
    move_to_new_group(db, card, card_update)

    # Update fields
    if card_update.title is not None:
        card.title = card_update.title
    if card_update.markdown_content is not None:
        card.markdown_content = card_update.markdown_content
    if card_update.duration is not None:
        card.duration = card_update.duration
    if card_update.camera_direction is not None:
        card.camera_direction = card_update.camera_direction
    if card_update.dialogue is not None:
        card.dialogue = card_update.dialogue
    if "placeholder_config" in card_update.model_fields_set:
        card.placeholder_config = dump_placeholder_config(card_update.placeholder_config)
    if card_update.shot_status is not None:
        card.shot_status = card_update.shot_status
    if "shoot_note" in card_update.model_fields_set:
        card.shoot_note = (card_update.shoot_note or "").strip() or None
    if "colour" in card_update.model_fields_set:
        card.colour = card_update.colour
    
    db.commit()
    db.refresh(card)

    logger.info(f"Card updated: {card_id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_updated(
        storyboard_id,
        {
            "id": card.id,
            "title": card.title,
            "markdown_content": card.markdown_content,
            "card_type": card.card_type.value,
            "position": card.position,
            "duration": card.duration,
            "camera_direction": card.camera_direction,
            "placeholder_config": card.placeholder_config,
            "shot_status": card.shot_status,
            "shoot_note": card.shoot_note,
            "colour": card.colour
        },
        current_user.id
    )

    return card


@router.get("/{card_id}/thumbnail")
async def get_card_thumbnail(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """The card's placeholder image (PNG), drawn from its placeholder_config."""
    await get_storyboard_with_access(storyboard_id, current_user, db)

    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )

    return Response(
        content=card_placeholder(card.placeholder_config, card.camera_direction),
        media_type="image/png",
        headers={"Cache-Control": "private, no-cache"}
    )


@router.put("/{card_id}/reorder", response_model=CardResponse)
async def reorder_card(
    storyboard_id: int,
    card_id: int,
    reorder_data: CardReorder,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Reorder a card to a new position.
    
    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        reorder_data: New position data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Reordered card
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )
    
    old_position = card.position
    new_position = reorder_data.new_position

    # Positions count within the card's own group: scenes, or its scene's shots
    max_position = sibling_count(db, card)
    if new_position < 1 or new_position > max_position:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid position. Must be between 1 and {max_position}"
        )

    place_among_siblings(db, card, new_position)
    db.commit()
    db.refresh(card)

    logger.info(f"Card reordered: {card_id} from position {old_position} to {new_position}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_reordered(
        storyboard_id,
        card_id,
        new_position,
        current_user.id
    )

    return card


@router.delete("/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_card(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete a card.
    
    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        current_user: Current authenticated user
        db: Database session
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )
    
    group = (card.card_type, card.parent_card_id)
    db.delete(card)
    db.flush()

    # Close the gap in the card's own group only
    renumber_siblings(db, storyboard_id, *group)
    db.commit()

    logger.info(f"Card deleted: {card_id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_deleted(storyboard_id, card_id, current_user.id)


@router.post("/{card_id}/images", response_model=CardImageResponse, status_code=status.HTTP_201_CREATED)
async def add_card_image(
    storyboard_id: int,
    card_id: int,
    image_data: CardImageCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Add an image to a card.
    
    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        image_data: Image data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Created card image
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)
    
    # Verify card exists
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    
    if not card:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Card not found"
        )
    
    # Create image
    image = CardImage(
        card_id=card_id,
        image_url=image_data.image_url,
        is_placeholder=image_data.is_placeholder,
        position=image_data.position
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    
    logger.info(f"Image added to card: {card_id}")
    return image


@router.get("/{card_id}/images", response_model=List[CardImageResponse])
async def list_card_images(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List images for a card.

    Args:
        storyboard_id: Storyboard ID
        card_id: Card ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of card images
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    images = db.query(CardImage).filter(
        CardImage.card_id == card_id
    ).order_by(CardImage.position).all()

    return images


@router.post("/{card_id}/move", response_model=CardResponse)
async def move_card_to_scene(
    storyboard_id: int,
    card_id: int,
    move_data: CardMoveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Move a shot to a different scene.

    Args:
        storyboard_id: Storyboard ID
        card_id: Shot card ID to move
        move_data: Target scene and position
        current_user: Current authenticated user
        db: Database session

    Returns:
        Updated card
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)

    try:
        card = move_shot_to_scene(
            db,
            storyboard_id,
            card_id,
            move_data.new_parent_card_id,
            move_data.new_position
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )

    logger.info(f"Card {card_id} moved to scene {move_data.new_parent_card_id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast to connected clients
    await ws_manager.broadcast_card_updated(
        storyboard_id,
        {
            "id": card.id,
            "title": card.title,
            "markdown_content": card.markdown_content,
            "card_type": card.card_type.value,
            "position": card.position,
            "parent_card_id": card.parent_card_id,
            "duration": card.duration,
            "camera_direction": card.camera_direction,
            "placeholder_config": card.placeholder_config
        },
        current_user.id
    )

    return card


# Create a separate router for scene-level operations
scenes_router = APIRouter(prefix="/storyboards/{storyboard_id}/scenes", tags=["scenes"])


@scenes_router.put("/reorder")
async def reorder_storyboard_scenes(
    storyboard_id: int,
    reorder_data: ScenesReorderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Reorder scenes in a storyboard.

    Args:
        storyboard_id: Storyboard ID
        reorder_data: New order of scene IDs
        current_user: Current authenticated user
        db: Database session

    Returns:
        Success message
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)

    try:
        reorder_scenes(db, storyboard_id, reorder_data.scene_order)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )

    logger.info(f"Scenes reordered in storyboard {storyboard_id}")
    merge_card_changes(db, storyboard_id, current_user.id)

    # Broadcast scene reorder to connected clients
    await ws_manager.broadcast(
        storyboard_id,
        {
            "type": "scenes_reordered",
            "scene_order": reorder_data.scene_order,
            "user_id": current_user.id
        }
    )

    return {"message": "Scenes reordered successfully"}
