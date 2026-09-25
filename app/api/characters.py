"""
Character API endpoints.
"""
import logging
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models import get_db, User, Storyboard, Character
from app.api.character_schemas import (
    CharacterCreate, CharacterUpdate, CharacterResponse, CharacterListResponse
)
from app.api.dependencies import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storyboards/{storyboard_id}/characters", tags=["characters"])


async def get_storyboard_with_access(
    storyboard_id: int,
    user: User,
    db: Session,
    require_editor: bool = False
) -> Storyboard:
    """Get storyboard if user has access (edit access if require_editor)."""
    from app.api.storyboards import get_user_storyboard
    return await get_user_storyboard(storyboard_id, user, db, require_editor=require_editor)


@router.post("", response_model=CharacterResponse, status_code=status.HTTP_201_CREATED)
async def create_character(
    storyboard_id: int,
    character_data: CharacterCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Create a new character in a storyboard.

    Args:
        storyboard_id: Storyboard ID
        character_data: Character creation data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Created character
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)

    # Check for duplicate character name (case-insensitive) within the storyboard
    existing = db.query(Character).filter(
        Character.storyboard_id == storyboard_id,
        Character.name.ilike(character_data.name)
    ).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character_data.name}' already exists in this storyboard"
        )

    character = Character(
        storyboard_id=storyboard_id,
        user_id=current_user.id,
        name=character_data.name,
        description=character_data.description,
        character_notes=character_data.character_notes
    )
    db.add(character)
    db.commit()
    db.refresh(character)

    logger.info(f"Character created: {character.id} in storyboard {storyboard_id}")
    return character


@router.get("", response_model=CharacterListResponse)
async def list_characters(
    storyboard_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    List all characters in a storyboard.

    Args:
        storyboard_id: Storyboard ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        List of characters
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    characters = db.query(Character).filter(
        Character.storyboard_id == storyboard_id
    ).order_by(Character.name).all()

    return {
        "characters": characters,
        "total": len(characters)
    }


@router.get("/{character_id}", response_model=CharacterResponse)
async def get_character(
    storyboard_id: int,
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get a specific character.

    Args:
        storyboard_id: Storyboard ID
        character_id: Character ID
        current_user: Current authenticated user
        db: Database session

    Returns:
        Character
    """
    await get_storyboard_with_access(storyboard_id, current_user, db)

    character = db.query(Character).filter(
        Character.id == character_id,
        Character.storyboard_id == storyboard_id
    ).first()

    if not character:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Character not found"
        )

    return character


@router.put("/{character_id}", response_model=CharacterResponse)
async def update_character(
    storyboard_id: int,
    character_id: int,
    character_update: CharacterUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update a character.

    Args:
        storyboard_id: Storyboard ID
        character_id: Character ID
        character_update: Update data
        current_user: Current authenticated user
        db: Database session

    Returns:
        Updated character
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)

    character = db.query(Character).filter(
        Character.id == character_id,
        Character.storyboard_id == storyboard_id
    ).first()

    if not character:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Character not found"
        )

    if character_update.name is not None:
        character.name = character_update.name
    if character_update.description is not None:
        character.description = character_update.description
    if character_update.character_notes is not None:
        character.character_notes = character_update.character_notes

    db.commit()
    db.refresh(character)

    logger.info(f"Character updated: {character_id}")
    return character


@router.delete("/{character_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_character(
    storyboard_id: int,
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete a character.

    Args:
        storyboard_id: Storyboard ID
        character_id: Character ID
        current_user: Current authenticated user
        db: Database session
    """
    await get_storyboard_with_access(storyboard_id, current_user, db, require_editor=True)

    character = db.query(Character).filter(
        Character.id == character_id,
        Character.storyboard_id == storyboard_id
    ).first()

    if not character:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Character not found"
        )

    db.delete(character)
    db.commit()

    logger.info(f"Character deleted: {character_id}")
