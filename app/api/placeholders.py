"""
Placeholder image API endpoints.
"""
import logging
from typing import Optional
from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.services.placeholder_generator import (
    generate_placeholder,
    get_available_shot_types,
    normalize_shot_type
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/placeholders", tags=["placeholders"])


@router.get("/image")
async def get_placeholder_image(
    camera_direction: Optional[str] = Query(None, description="Camera direction or shot type")
):
    """
    Generate a placeholder image based on camera direction.

    Args:
        camera_direction: The camera direction (e.g., "WIDE SHOT", "CLOSE UP", "OTS")

    Returns:
        PNG image
    """
    image_bytes = generate_placeholder(camera_direction)

    return Response(
        content=image_bytes,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=86400",  # Cache for 24 hours
        }
    )


@router.get("/types")
async def list_shot_types():
    """
    List all available shot types for placeholder generation.

    Returns:
        List of shot type identifiers and their descriptions
    """
    shot_types = get_available_shot_types()

    descriptions = {
        "wide": "Wide Shot / Establishing Shot - Full scene view",
        "medium": "Medium Shot - Waist up",
        "medium_close": "Medium Close-Up - Chest up",
        "close": "Close-Up - Head and shoulders",
        "extreme_close": "Extreme Close-Up - Face only",
        "ots": "Over-the-Shoulder - From behind one subject",
        "two_shot": "Two Shot - Two subjects in frame",
        "pov": "Point of View - First person perspective",
        "high_angle": "High Angle - Looking down",
        "low_angle": "Low Angle - Looking up",
        "aerial": "Aerial / Drone - Bird's eye view",
    }

    return {
        "shot_types": [
            {
                "id": shot_type,
                "description": descriptions.get(shot_type, shot_type),
                "example_directions": get_example_directions(shot_type)
            }
            for shot_type in shot_types
        ]
    }


def get_example_directions(shot_type: str) -> list:
    """Get example camera directions that map to this shot type."""
    examples = {
        "wide": ["WIDE SHOT", "WS", "ESTABLISHING", "MASTER SHOT", "FULL SHOT"],
        "medium": ["MEDIUM SHOT", "MS", "MID SHOT"],
        "medium_close": ["MEDIUM CLOSE-UP", "MCU"],
        "close": ["CLOSE UP", "CU", "CLOSE-UP"],
        "extreme_close": ["EXTREME CLOSE UP", "ECU", "XCU"],
        "ots": ["OVER THE SHOULDER", "OTS"],
        "two_shot": ["TWO SHOT", "2-SHOT"],
        "pov": ["POV", "POINT OF VIEW"],
        "high_angle": ["HIGH ANGLE", "BIRD'S EYE", "OVERHEAD"],
        "low_angle": ["LOW ANGLE", "WORM'S EYE", "GROUND LEVEL"],
        "aerial": ["AERIAL", "DRONE SHOT", "HELICOPTER"],
    }
    return examples.get(shot_type, [])


@router.get("/preview/{shot_type}")
async def preview_shot_type(shot_type: str):
    """
    Get a placeholder image for a specific shot type directly.

    Args:
        shot_type: The shot type ID (e.g., "wide", "close", "ots")

    Returns:
        PNG image
    """
    # Map shot type to a representative camera direction
    direction_map = {
        "wide": "WIDE SHOT",
        "medium": "MEDIUM SHOT",
        "medium_close": "MEDIUM CLOSE UP",
        "close": "CLOSE UP",
        "extreme_close": "EXTREME CLOSE UP",
        "ots": "OVER THE SHOULDER",
        "two_shot": "TWO SHOT",
        "pov": "POV",
        "high_angle": "HIGH ANGLE",
        "low_angle": "LOW ANGLE",
        "aerial": "AERIAL",
    }

    camera_direction = direction_map.get(shot_type, shot_type.upper())
    image_bytes = generate_placeholder(camera_direction)

    return Response(
        content=image_bytes,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=86400",
        }
    )
