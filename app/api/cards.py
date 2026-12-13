"""
Card API endpoints.
"""
import logging
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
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
    reorder_scenes
)
from app.services.script_sync import merge_card_changes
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


async def reorder_cards(storyboard_id: int, db: Session) -> None:
    """Reorder all cards in a storyboard to ensure consecutive positions."""
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()
    
    for idx, card in enumerate(cards, start=1):
        card.position = idx
    db.commit()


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
    parent_card_id = card_data.parent_card_id

    # Validate parent card based on card type
    try:
        validate_parent_card(db, storyboard_id, card_type, parent_card_id)
    except ValueError as e:
        # For shots without parent, auto-create/get default scene
        if card_type == CardType.SHOT and parent_card_id is None:
            default_scene = get_or_create_default_scene(db, storyboard_id)
            parent_card_id = default_scene.id
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(e)
            )

    # Determine position based on card type
    if card_type == CardType.SCENE:
        # Scene position is among scenes only
        if card_data.position is not None:
            position = card_data.position
            # Shift existing scenes at or after this position
            cards_to_shift = db.query(Card).filter(
                Card.storyboard_id == storyboard_id,
                Card.card_type == CardType.SCENE,
                Card.position >= position
            ).order_by(Card.position.desc()).all()

            for card_obj in cards_to_shift:
                card_obj.position = card_obj.position + 1
            db.commit()
        else:
            # Add to end of scenes
            max_position = db.query(func.max(Card.position)).filter(
                Card.storyboard_id == storyboard_id,
                Card.card_type == CardType.SCENE
            ).scalar()
            position = (max_position or 0) + 1
    else:
        # Shot/note position is within parent scene
        if card_data.position is not None:
            position = card_data.position
            # Shift existing shots within same parent
            cards_to_shift = db.query(Card).filter(
                Card.storyboard_id == storyboard_id,
                Card.parent_card_id == parent_card_id,
                Card.position >= position
            ).order_by(Card.position.desc()).all()

            for card_obj in cards_to_shift:
                card_obj.position = card_obj.position + 1
            db.commit()
        else:
            # Add to end of parent's children
            max_position = db.query(func.max(Card.position)).filter(
                Card.storyboard_id == storyboard_id,
                Card.parent_card_id == parent_card_id
            ).scalar()
            position = (max_position or 0) + 1

    # Create card
    card = Card(
        storyboard_id=storyboard_id,
        title=card_data.title,
        markdown_content=card_data.markdown_content,
        card_type=card_type,
        parent_card_id=parent_card_id,
        position=position,
        duration=card_data.duration,
        camera_direction=card_data.camera_direction,
        dialogue=card_data.dialogue,
        placeholder_config=dump_placeholder_config(card_data.placeholder_config),
        colour=card_data.colour
    )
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
    
    # Shift positions of cards after the insertion point
    cards_to_shift = db.query(Card).filter(
        Card.storyboard_id == storyboard_id,
        Card.position > after_card.position
    ).order_by(Card.position.desc()).all()
    
    for card_obj in cards_to_shift:
        old_pos = card_obj.position
        card_obj.position = old_pos + 1
    db.commit()  # Commit the shifts first
    
    # Create new card
    new_position = after_card.position + 1
    card = Card(
        storyboard_id=storyboard_id,
        title=card_data.title,
        markdown_content=card_data.markdown_content,
        card_type=CardType(card_data.card_type),
        parent_card_id=card_data.parent_card_id,
        position=new_position,
        duration=card_data.duration,
        camera_direction=card_data.camera_direction,
        dialogue=card_data.dialogue,
        placeholder_config=dump_placeholder_config(card_data.placeholder_config)
    )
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
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List all cards in a storyboard (flat list).

    For hierarchical view, use GET /storyboards/{id}/cards/hierarchy

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of cards
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id
    ).order_by(Card.position).all()

    return {
        "cards": cards,
        "total": len(cards)
    }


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
    
    # Update fields
    if card_update.title is not None:
        card.title = card_update.title
    if card_update.markdown_content is not None:
        card.markdown_content = card_update.markdown_content
    if card_update.card_type is not None:
        card.card_type = CardType(card_update.card_type)
    if card_update.parent_card_id is not None:
        card.parent_card_id = card_update.parent_card_id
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
    
    # Validate new position is within valid range
    max_position = db.query(Card).filter(Card.storyboard_id == storyboard_id).count()
    if new_position < 1 or new_position > max_position:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid position. Must be between 1 and {max_position}"
        )
    
    if old_position == new_position:
        return card
    
    # Shift other cards
    if new_position < old_position:
        # Moving up: shift cards down
        db.query(Card).filter(
            Card.storyboard_id == storyboard_id,
            Card.position >= new_position,
            Card.position < old_position
        ).update({Card.position: Card.position + 1})
    else:
        # Moving down: shift cards up
        db.query(Card).filter(
            Card.storyboard_id == storyboard_id,
            Card.position > old_position,
            Card.position <= new_position
        ).update({Card.position: Card.position - 1})
    
    card.position = new_position
    db.commit()
    db.refresh(card)
    
    # Ensure positions are consecutive
    await reorder_cards(storyboard_id, db)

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
    
    db.delete(card)
    db.commit()

    # Reorder remaining cards
    await reorder_cards(storyboard_id, db)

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
