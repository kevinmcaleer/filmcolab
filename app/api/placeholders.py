"""
Placeholder image API endpoints.
"""
import logging
from typing import Optional
from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import ValidationError

from app.services.placeholder_generator import (
    generate_placeholder,
    get_available_shot_types,
    normalize_shot_type
)
from app.services.placeholder_layers import (
    OPTION_GROUPS,
    PlaceholderConfig,
    config_from_camera_direction,
    decode_config,
    render_placeholder,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/placeholders", tags=["placeholders"])


PNG_HEADERS = {"Cache-Control": "public, max-age=86400"}  # Cache for 24 hours


def png_response(image_bytes: bytes) -> Response:
    return Response(content=image_bytes, media_type="image/png", headers=PNG_HEADERS)


def parse_config(encoded: str) -> PlaceholderConfig:
    """Decode a ?config= value, turning bad input into a 422."""
    try:
        return decode_config(encoded)
    except (ValueError, ValidationError) as error:
        logger.info("Rejected placeholder config: %s", error)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="config is not a valid placeholder config"
        )


@router.get("/image")
async def get_placeholder_image(
    camera_direction: Optional[str] = Query(None, description="Camera direction or shot type"),
    config: Optional[str] = Query(None, description="Base64url JSON PlaceholderConfig (layered image)")
):
    """
    Generate a placeholder image.

    With ``config`` the layered generator draws exactly that config; otherwise
    the classic image for the camera direction is returned.

    Args:
        camera_direction: The camera direction (e.g., "WIDE SHOT", "CLOSE UP", "OTS")
        config: An encoded PlaceholderConfig (see /api/placeholders/options)

    Returns:
        PNG image
    """
    if config:
        return png_response(render_placeholder(parse_config(config)))
    return png_response(generate_placeholder(camera_direction))


@router.get("/options")
async def list_placeholder_options():
    """
    The controls of the layered placeholder generator, grouped for the editor,
    with the default config.
    """
    return {"groups": OPTION_GROUPS, "defaults": PlaceholderConfig().model_dump()}


@router.get("/defaults", response_model=PlaceholderConfig)
async def placeholder_defaults(
    camera_direction: Optional[str] = Query(None, description="Camera direction to start from")
):
    """The config a card starts with for its camera direction (used by Reset)."""
    return config_from_camera_direction(camera_direction)


@router.get("/types")
async def list_shot_types():
    """
    List all available shot types for placeholder generation.

    Returns:
        List of shot type identifiers and their descriptions
    """
    shot_types = get_available_shot_types()

    descriptions = {
        "talking_head": "Talking head - Talking to camera",
        "screen_recording": "Screen recording - What's on the computer",
        "broll": "B-roll - Cutaways over what is said",
        "top_down": "Top-down - Looking down on the bench",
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
        "talking_head": ["TALKING HEAD", "TO CAMERA", "A-ROLL"],
        "screen_recording": ["SCREEN RECORDING", "SCREENCAST", "SCREEN CAPTURE"],
        "broll": ["B-ROLL", "CUTAWAY"],
        "top_down": ["TOP DOWN", "FLAT LAY"],
        "wide": ["WIDE SHOT", "WS", "ESTABLISHING", "MASTER SHOT", "FULL SHOT"],
        "medium": ["MEDIUM SHOT", "MS", "MID SHOT"],
        "medium_close": ["MEDIUM CLOSE-UP", "MCU"],
        "close": ["CLOSE UP", "CU", "CLOSE-UP", "CLOSE ON"],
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
        "talking_head": "TALKING HEAD",
        "screen_recording": "SCREEN RECORDING",
        "broll": "B-ROLL",
        "top_down": "TOP DOWN",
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
