"""
Placeholder image generator for storyboard cards.
Generates simple grey silhouette images based on camera direction/shot type.
Similar to Final Cut Pro's placeholder generator.
"""
import io
import logging
from typing import Optional, Tuple
from PIL import Image, ImageDraw

logger = logging.getLogger(__name__)

# Image dimensions (16:9 aspect ratio)
IMAGE_WIDTH = 640
IMAGE_HEIGHT = 360

# Colors
BACKGROUND_COLOR = (200, 200, 200)  # Light grey
FIGURE_COLOR = (255, 255, 255)  # White
GUIDE_COLOR = (170, 170, 170)  # Medium grey for framing guides
ACCENT_COLOR = (240, 240, 240)  # Slightly darker white for details


def normalize_shot_type(camera_direction: Optional[str]) -> str:
    """Normalize camera direction string to a standard shot type."""
    if not camera_direction:
        return "medium"

    direction = camera_direction.upper().strip()

    # Wide shots
    if any(term in direction for term in ["WIDE", "WS", "ESTABLISHING", "MASTER", "FULL"]):
        return "wide"

    # MCU contains "CU", so check it before close-ups
    if "MCU" in direction:
        return "medium_close"

    # Close ups
    if any(term in direction for term in ["CLOSE UP", "CLOSEUP", "CU", "CLOSE-UP"]):
        if any(term in direction for term in ["EXTREME", "ECU", "XCU"]):
            return "extreme_close"
        return "close"

    # Medium shots
    if any(term in direction for term in ["MEDIUM", "MS", "MID"]):
        if "CLOSE" in direction:
            return "medium_close"
        return "medium"

    # Over the shoulder
    if any(term in direction for term in ["OTS", "OVER THE SHOULDER", "OVER-THE-SHOULDER"]):
        return "ots"

    # Two shot
    if any(term in direction for term in ["TWO SHOT", "TWO-SHOT", "2-SHOT", "2 SHOT"]):
        return "two_shot"

    # POV
    if "POV" in direction or "POINT OF VIEW" in direction:
        return "pov"

    # High angle
    if any(term in direction for term in ["HIGH", "BIRD", "OVERHEAD", "TOP"]):
        return "high_angle"

    # Low angle
    if any(term in direction for term in ["LOW", "WORM", "GROUND"]):
        return "low_angle"

    # Aerial/Drone
    if any(term in direction for term in ["AERIAL", "DRONE", "HELICOPTER"]):
        return "aerial"

    # Default to medium
    return "medium"


def draw_figure(draw: ImageDraw, center_x: int, scale: float = 1.0, y_offset: int = 0):
    """Draw a simple human figure silhouette."""
    # Head
    head_radius = int(25 * scale)
    head_y = int(80 * scale) + y_offset
    draw.ellipse(
        [center_x - head_radius, head_y - head_radius,
         center_x + head_radius, head_y + head_radius],
        fill=FIGURE_COLOR
    )

    # Body (torso)
    body_top = head_y + head_radius + 5
    body_bottom = int(200 * scale) + y_offset
    body_width = int(40 * scale)
    draw.rectangle(
        [center_x - body_width, body_top,
         center_x + body_width, body_bottom],
        fill=FIGURE_COLOR
    )

    # Shoulders
    shoulder_width = int(60 * scale)
    shoulder_height = int(15 * scale)
    draw.rectangle(
        [center_x - shoulder_width, body_top,
         center_x + shoulder_width, body_top + shoulder_height],
        fill=FIGURE_COLOR
    )

    # Arms
    arm_width = int(12 * scale)
    arm_length = int(80 * scale)
    # Left arm
    draw.rectangle(
        [center_x - shoulder_width - arm_width, body_top,
         center_x - shoulder_width, body_top + arm_length],
        fill=FIGURE_COLOR
    )
    # Right arm
    draw.rectangle(
        [center_x + shoulder_width, body_top,
         center_x + shoulder_width + arm_width, body_top + arm_length],
        fill=FIGURE_COLOR
    )




def generate_wide_shot() -> Image.Image:
    """Generate a wide shot placeholder - full figure with environment."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Draw ground line
    ground_y = IMAGE_HEIGHT - 60
    draw.rectangle([0, ground_y, IMAGE_WIDTH, IMAGE_HEIGHT], fill=ACCENT_COLOR)

    # Draw small figure (far away)
    draw_figure(draw, IMAGE_WIDTH // 2, scale=0.6, y_offset=80)

    # Draw framing guides

    return img


def generate_medium_shot() -> Image.Image:
    """Generate a medium shot placeholder - waist up."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Draw figure (medium scale, cropped at waist)
    draw_figure(draw, IMAGE_WIDTH // 2, scale=1.2, y_offset=-20)

    # Draw crop line indicator
    draw.line([(0, IMAGE_HEIGHT - 40), (IMAGE_WIDTH, IMAGE_HEIGHT - 40)],
              fill=GUIDE_COLOR, width=2)


    return img


def generate_close_up() -> Image.Image:
    """Generate a close-up placeholder - head and shoulders."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Large head
    head_radius = 80
    center_x = IMAGE_WIDTH // 2
    center_y = IMAGE_HEIGHT // 2 - 20
    draw.ellipse(
        [center_x - head_radius, center_y - head_radius,
         center_x + head_radius, center_y + head_radius],
        fill=FIGURE_COLOR
    )

    # Shoulders (partial)
    shoulder_top = center_y + head_radius
    draw.rectangle(
        [center_x - 120, shoulder_top,
         center_x + 120, IMAGE_HEIGHT + 20],
        fill=FIGURE_COLOR
    )


    return img


def generate_extreme_close_up() -> Image.Image:
    """Generate an extreme close-up placeholder - face only."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Very large head filling frame
    head_radius = 150
    center_x = IMAGE_WIDTH // 2
    center_y = IMAGE_HEIGHT // 2
    draw.ellipse(
        [center_x - head_radius, center_y - head_radius,
         center_x + head_radius, center_y + head_radius],
        fill=FIGURE_COLOR
    )

    # Eyes (simple shapes)
    eye_y = center_y - 20
    eye_radius = 15
    draw.ellipse([center_x - 50 - eye_radius, eye_y - eye_radius,
                  center_x - 50 + eye_radius, eye_y + eye_radius], fill=ACCENT_COLOR)
    draw.ellipse([center_x + 50 - eye_radius, eye_y - eye_radius,
                  center_x + 50 + eye_radius, eye_y + eye_radius], fill=ACCENT_COLOR)

    return img


def generate_ots_shot() -> Image.Image:
    """Generate an over-the-shoulder placeholder."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Foreground figure (shoulder/back of head) - left side, out of focus feel
    draw.rectangle([0, 50, 180, IMAGE_HEIGHT], fill=ACCENT_COLOR)
    draw.ellipse([80, 20, 220, 160], fill=ACCENT_COLOR)  # Back of head

    # Background figure (facing camera) - smaller
    draw_figure(draw, IMAGE_WIDTH - 180, scale=0.8, y_offset=30)


    return img


def generate_two_shot() -> Image.Image:
    """Generate a two-shot placeholder - two figures."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Two figures side by side
    draw_figure(draw, IMAGE_WIDTH // 3, scale=0.9, y_offset=20)
    draw_figure(draw, 2 * IMAGE_WIDTH // 3, scale=0.9, y_offset=20)


    return img


def generate_pov_shot() -> Image.Image:
    """Generate a POV placeholder - first person perspective."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Hands at bottom of frame
    hand_width = 60
    hand_height = 80
    # Left hand
    draw.ellipse([50, IMAGE_HEIGHT - hand_height - 20,
                  50 + hand_width, IMAGE_HEIGHT - 20], fill=FIGURE_COLOR)
    # Right hand
    draw.ellipse([IMAGE_WIDTH - 50 - hand_width, IMAGE_HEIGHT - hand_height - 20,
                  IMAGE_WIDTH - 50, IMAGE_HEIGHT - 20], fill=FIGURE_COLOR)

    # Something in the distance (simple rectangle as object of focus)
    draw.rectangle([IMAGE_WIDTH // 2 - 60, IMAGE_HEIGHT // 2 - 40,
                    IMAGE_WIDTH // 2 + 60, IMAGE_HEIGHT // 2 + 40], fill=ACCENT_COLOR)

    # POV indicator lines (like looking through viewfinder)
    draw.line([(0, 0), (100, 80)], fill=GUIDE_COLOR, width=2)
    draw.line([(IMAGE_WIDTH, 0), (IMAGE_WIDTH - 100, 80)], fill=GUIDE_COLOR, width=2)
    draw.line([(0, IMAGE_HEIGHT), (100, IMAGE_HEIGHT - 80)], fill=GUIDE_COLOR, width=2)
    draw.line([(IMAGE_WIDTH, IMAGE_HEIGHT), (IMAGE_WIDTH - 100, IMAGE_HEIGHT - 80)], fill=GUIDE_COLOR, width=2)

    return img


def generate_high_angle() -> Image.Image:
    """Generate a high angle placeholder - looking down."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Figure from above (mainly see top of head and shoulders)
    center_x = IMAGE_WIDTH // 2
    center_y = IMAGE_HEIGHT // 2

    # Top of head (larger circle)
    draw.ellipse([center_x - 60, center_y - 60, center_x + 60, center_y + 60], fill=FIGURE_COLOR)

    # Shoulders (wider ellipse below)
    draw.ellipse([center_x - 100, center_y + 20, center_x + 100, center_y + 100], fill=FIGURE_COLOR)

    # Arrow indicating camera angle
    draw.polygon([(IMAGE_WIDTH - 60, 30), (IMAGE_WIDTH - 30, 60), (IMAGE_WIDTH - 50, 60),
                  (IMAGE_WIDTH - 50, 100), (IMAGE_WIDTH - 70, 100), (IMAGE_WIDTH - 70, 60),
                  (IMAGE_WIDTH - 90, 60)], fill=GUIDE_COLOR)

    return img


def generate_low_angle() -> Image.Image:
    """Generate a low angle placeholder - looking up."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Figure from below (exaggerated perspective)
    center_x = IMAGE_WIDTH // 2

    # Large body/legs at bottom
    draw.polygon([(center_x - 150, IMAGE_HEIGHT), (center_x + 150, IMAGE_HEIGHT),
                  (center_x + 60, 200), (center_x - 60, 200)], fill=FIGURE_COLOR)

    # Smaller head at top
    draw.ellipse([center_x - 40, 120, center_x + 40, 200], fill=FIGURE_COLOR)

    # Arrow indicating camera angle
    draw.polygon([(IMAGE_WIDTH - 60, IMAGE_HEIGHT - 30), (IMAGE_WIDTH - 30, IMAGE_HEIGHT - 60),
                  (IMAGE_WIDTH - 50, IMAGE_HEIGHT - 60), (IMAGE_WIDTH - 50, IMAGE_HEIGHT - 100),
                  (IMAGE_WIDTH - 70, IMAGE_HEIGHT - 100), (IMAGE_WIDTH - 70, IMAGE_HEIGHT - 60),
                  (IMAGE_WIDTH - 90, IMAGE_HEIGHT - 60)], fill=GUIDE_COLOR)

    return img


def generate_aerial() -> Image.Image:
    """Generate an aerial/drone shot placeholder."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Bird's eye view - small figures from very high
    for i, (x, y) in enumerate([(200, 150), (350, 200), (450, 160), (280, 280)]):
        radius = 8
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=FIGURE_COLOR)

    # Ground features (roads/paths)
    draw.line([(0, IMAGE_HEIGHT // 2), (IMAGE_WIDTH, IMAGE_HEIGHT // 2 - 50)],
              fill=ACCENT_COLOR, width=20)
    draw.line([(IMAGE_WIDTH // 3, 0), (IMAGE_WIDTH // 3 + 50, IMAGE_HEIGHT)],
              fill=ACCENT_COLOR, width=15)

    # Drone icon in corner
    draw.text((IMAGE_WIDTH - 80, 20), "AERIAL", fill=GUIDE_COLOR)

    return img


def generate_medium_close() -> Image.Image:
    """Generate a medium close-up placeholder - chest up."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    center_x = IMAGE_WIDTH // 2

    # Head
    head_radius = 50
    head_y = 100
    draw.ellipse([center_x - head_radius, head_y - head_radius,
                  center_x + head_radius, head_y + head_radius], fill=FIGURE_COLOR)

    # Upper body
    draw.rectangle([center_x - 80, head_y + head_radius,
                    center_x + 80, IMAGE_HEIGHT + 20], fill=FIGURE_COLOR)

    # Shoulders
    draw.rectangle([center_x - 100, head_y + head_radius,
                    center_x + 100, head_y + head_radius + 30], fill=FIGURE_COLOR)


    return img


# Mapping of shot types to generator functions
SHOT_GENERATORS = {
    "wide": generate_wide_shot,
    "medium": generate_medium_shot,
    "medium_close": generate_medium_close,
    "close": generate_close_up,
    "extreme_close": generate_extreme_close_up,
    "ots": generate_ots_shot,
    "two_shot": generate_two_shot,
    "pov": generate_pov_shot,
    "high_angle": generate_high_angle,
    "low_angle": generate_low_angle,
    "aerial": generate_aerial,
}


def generate_placeholder(camera_direction: Optional[str] = None) -> bytes:
    """
    Generate a placeholder image based on camera direction.

    Args:
        camera_direction: The camera direction/shot type string

    Returns:
        PNG image as bytes
    """
    shot_type = normalize_shot_type(camera_direction)
    generator = SHOT_GENERATORS.get(shot_type, generate_medium_shot)

    logger.info(f"Generating placeholder for '{camera_direction}' -> {shot_type}")

    img = generator()

    # Convert to bytes
    buffer = io.BytesIO()
    img.save(buffer, format='PNG')
    buffer.seek(0)

    return buffer.getvalue()


def get_available_shot_types() -> list:
    """Return list of available shot types."""
    return list(SHOT_GENERATORS.keys())
