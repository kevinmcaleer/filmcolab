"""
Metadata API endpoints for locations, props, and card assignments.
"""
import logging
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models import (
    get_db, User, Storyboard, Card,
    Location, CardLocation, Prop, CardProp, Character, CardCast
)
from app.api.metadata_schemas import (
    LocationCreate, LocationUpdate, LocationResponse, LocationListResponse,
    PropCreate, PropUpdate, PropResponse, PropListResponse,
    CardLocationAssign, CardLocationResponse,
    CardPropAssign, CardPropResponse,
    CardCastAssign, CardCastResponse
)
from app.api.dependencies import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["metadata"])


# ============================================
# Helper Functions
# ============================================

async def get_storyboard_with_access(
    storyboard_id: int, user: User, db: Session, require_editor: bool = False
) -> Storyboard:
    """Get storyboard if user has access."""
    from app.api.storyboards import get_user_storyboard
    return await get_user_storyboard(storyboard_id, user, db, require_editor=require_editor)


async def get_card_with_access(
    storyboard_id: int, card_id: int, user: User, db: Session, require_editor: bool = False
) -> Card:
    """Get card if user has access to its storyboard (edit access if require_editor)."""
    await get_storyboard_with_access(storyboard_id, user, db, require_editor=require_editor)
    card = db.query(Card).filter(
        Card.id == card_id,
        Card.storyboard_id == storyboard_id
    ).first()
    if not card:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Card not found")
    return card


# ============================================
# Location Endpoints
# ============================================

@router.post("/locations", response_model=LocationResponse, status_code=status.HTTP_201_CREATED)
async def create_location(
    location_data: LocationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Create a new location."""
    location = Location(
        user_id=current_user.id,
        name=location_data.name,
        address=location_data.address,
        description=location_data.description,
        notes=location_data.notes
    )
    db.add(location)
    db.commit()
    db.refresh(location)
    logger.info(f"Location created: {location.id}")
    return location


@router.get("/locations", response_model=LocationListResponse)
async def list_locations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List all locations for current user."""
    locations = db.query(Location).filter(
        Location.user_id == current_user.id
    ).order_by(Location.name).all()
    return {"locations": locations, "total": len(locations)}


@router.get("/locations/{location_id}", response_model=LocationResponse)
async def get_location(
    location_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get a specific location."""
    location = db.query(Location).filter(
        Location.id == location_id,
        Location.user_id == current_user.id
    ).first()
    if not location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found")
    return location


@router.put("/locations/{location_id}", response_model=LocationResponse)
async def update_location(
    location_id: int,
    location_update: LocationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update a location."""
    location = db.query(Location).filter(
        Location.id == location_id,
        Location.user_id == current_user.id
    ).first()
    if not location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found")

    if location_update.name is not None:
        location.name = location_update.name
    if location_update.address is not None:
        location.address = location_update.address
    if location_update.description is not None:
        location.description = location_update.description
    if location_update.notes is not None:
        location.notes = location_update.notes

    db.commit()
    db.refresh(location)
    logger.info(f"Location updated: {location_id}")
    return location


@router.delete("/locations/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_location(
    location_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Delete a location."""
    location = db.query(Location).filter(
        Location.id == location_id,
        Location.user_id == current_user.id
    ).first()
    if not location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found")

    db.delete(location)
    db.commit()
    logger.info(f"Location deleted: {location_id}")


# ============================================
# Prop Endpoints
# ============================================

@router.post("/props", response_model=PropResponse, status_code=status.HTTP_201_CREATED)
async def create_prop(
    prop_data: PropCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Create a new prop."""
    prop = Prop(
        user_id=current_user.id,
        name=prop_data.name,
        description=prop_data.description,
        notes=prop_data.notes
    )
    db.add(prop)
    db.commit()
    db.refresh(prop)
    logger.info(f"Prop created: {prop.id}")
    return prop


@router.get("/props", response_model=PropListResponse)
async def list_props(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List all props for current user."""
    props = db.query(Prop).filter(
        Prop.user_id == current_user.id
    ).order_by(Prop.name).all()
    return {"props": props, "total": len(props)}


@router.get("/props/{prop_id}", response_model=PropResponse)
async def get_prop(
    prop_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get a specific prop."""
    prop = db.query(Prop).filter(
        Prop.id == prop_id,
        Prop.user_id == current_user.id
    ).first()
    if not prop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prop not found")
    return prop


@router.put("/props/{prop_id}", response_model=PropResponse)
async def update_prop(
    prop_id: int,
    prop_update: PropUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Update a prop."""
    prop = db.query(Prop).filter(
        Prop.id == prop_id,
        Prop.user_id == current_user.id
    ).first()
    if not prop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prop not found")

    if prop_update.name is not None:
        prop.name = prop_update.name
    if prop_update.description is not None:
        prop.description = prop_update.description
    if prop_update.notes is not None:
        prop.notes = prop_update.notes

    db.commit()
    db.refresh(prop)
    logger.info(f"Prop updated: {prop_id}")
    return prop


@router.delete("/props/{prop_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_prop(
    prop_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Delete a prop."""
    prop = db.query(Prop).filter(
        Prop.id == prop_id,
        Prop.user_id == current_user.id
    ).first()
    if not prop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prop not found")

    db.delete(prop)
    db.commit()
    logger.info(f"Prop deleted: {prop_id}")


# ============================================
# Card Location Assignment Endpoints
# ============================================

@router.post(
    "/storyboards/{storyboard_id}/cards/{card_id}/locations",
    response_model=CardLocationResponse,
    status_code=status.HTTP_201_CREATED
)
async def assign_location_to_card(
    storyboard_id: int,
    card_id: int,
    assignment: CardLocationAssign,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Assign a location to a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    # Verify location exists and belongs to user
    location = db.query(Location).filter(
        Location.id == assignment.location_id,
        Location.user_id == current_user.id
    ).first()
    if not location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found")

    # Check if already assigned
    existing = db.query(CardLocation).filter(
        CardLocation.card_id == card_id,
        CardLocation.location_id == assignment.location_id
    ).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Location already assigned to card")

    card_location = CardLocation(card_id=card_id, location_id=assignment.location_id)
    db.add(card_location)
    db.commit()
    db.refresh(card_location)
    logger.info(f"Location {assignment.location_id} assigned to card {card_id}")
    return card_location


@router.get(
    "/storyboards/{storyboard_id}/cards/{card_id}/locations",
    response_model=List[CardLocationResponse]
)
async def list_card_locations(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List locations assigned to a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db)
    card_locations = db.query(CardLocation).filter(CardLocation.card_id == card_id).all()
    return card_locations


@router.delete(
    "/storyboards/{storyboard_id}/cards/{card_id}/locations/{location_id}",
    status_code=status.HTTP_204_NO_CONTENT
)
async def remove_location_from_card(
    storyboard_id: int,
    card_id: int,
    location_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Remove a location from a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    card_location = db.query(CardLocation).filter(
        CardLocation.card_id == card_id,
        CardLocation.location_id == location_id
    ).first()
    if not card_location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not assigned to card")

    db.delete(card_location)
    db.commit()
    logger.info(f"Location {location_id} removed from card {card_id}")


# ============================================
# Card Prop Assignment Endpoints
# ============================================

@router.post(
    "/storyboards/{storyboard_id}/cards/{card_id}/props",
    response_model=CardPropResponse,
    status_code=status.HTTP_201_CREATED
)
async def assign_prop_to_card(
    storyboard_id: int,
    card_id: int,
    assignment: CardPropAssign,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Assign a prop to a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    # Verify prop exists and belongs to user
    prop = db.query(Prop).filter(
        Prop.id == assignment.prop_id,
        Prop.user_id == current_user.id
    ).first()
    if not prop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prop not found")

    # Check if already assigned
    existing = db.query(CardProp).filter(
        CardProp.card_id == card_id,
        CardProp.prop_id == assignment.prop_id
    ).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Prop already assigned to card")

    card_prop = CardProp(card_id=card_id, prop_id=assignment.prop_id, quantity=assignment.quantity)
    db.add(card_prop)
    db.commit()
    db.refresh(card_prop)
    logger.info(f"Prop {assignment.prop_id} assigned to card {card_id}")
    return card_prop


@router.get(
    "/storyboards/{storyboard_id}/cards/{card_id}/props",
    response_model=List[CardPropResponse]
)
async def list_card_props(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List props assigned to a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db)
    card_props = db.query(CardProp).filter(CardProp.card_id == card_id).all()
    return card_props


@router.delete(
    "/storyboards/{storyboard_id}/cards/{card_id}/props/{prop_id}",
    status_code=status.HTTP_204_NO_CONTENT
)
async def remove_prop_from_card(
    storyboard_id: int,
    card_id: int,
    prop_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Remove a prop from a card."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    card_prop = db.query(CardProp).filter(
        CardProp.card_id == card_id,
        CardProp.prop_id == prop_id
    ).first()
    if not card_prop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prop not assigned to card")

    db.delete(card_prop)
    db.commit()
    logger.info(f"Prop {prop_id} removed from card {card_id}")


# ============================================
# Card Cast Assignment Endpoints
# ============================================

@router.post(
    "/storyboards/{storyboard_id}/cards/{card_id}/cast",
    response_model=CardCastResponse,
    status_code=status.HTTP_201_CREATED
)
async def assign_character_to_card(
    storyboard_id: int,
    card_id: int,
    assignment: CardCastAssign,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Assign a character to a card's cast."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    # Verify character exists and belongs to storyboard
    character = db.query(Character).filter(
        Character.id == assignment.character_id,
        Character.storyboard_id == storyboard_id
    ).first()
    if not character:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Character not found")

    # Check if already assigned
    existing = db.query(CardCast).filter(
        CardCast.card_id == card_id,
        CardCast.character_id == assignment.character_id
    ).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Character already in card cast")

    card_cast = CardCast(card_id=card_id, character_id=assignment.character_id)
    db.add(card_cast)
    db.commit()
    db.refresh(card_cast)
    logger.info(f"Character {assignment.character_id} assigned to card {card_id}")
    return card_cast


@router.get(
    "/storyboards/{storyboard_id}/cards/{card_id}/cast",
    response_model=List[CardCastResponse]
)
async def list_card_cast(
    storyboard_id: int,
    card_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """List characters in a card's cast."""
    await get_card_with_access(storyboard_id, card_id, current_user, db)
    card_cast = db.query(CardCast).filter(CardCast.card_id == card_id).all()
    return card_cast


@router.delete(
    "/storyboards/{storyboard_id}/cards/{card_id}/cast/{character_id}",
    status_code=status.HTTP_204_NO_CONTENT
)
async def remove_character_from_card(
    storyboard_id: int,
    card_id: int,
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Remove a character from a card's cast."""
    await get_card_with_access(storyboard_id, card_id, current_user, db, require_editor=True)

    card_cast = db.query(CardCast).filter(
        CardCast.card_id == card_id,
        CardCast.character_id == character_id
    ).first()
    if not card_cast:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Character not in card cast")

    db.delete(card_cast)
    db.commit()
    logger.info(f"Character {character_id} removed from card {card_id}")
