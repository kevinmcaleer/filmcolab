"""
Placeholder image generator for storyboard cards.
Generates simple grey silhouette images based on camera direction/shot type.
Similar to Final Cut Pro's placeholder generator.
"""
from functools import lru_cache
import io
import logging
from typing import Optional, Tuple
from PIL import Image, ImageDraw

from app.services.shot_kinds import shot_kind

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
    """Normalize camera direction string to a standard shot type (medium when it names none)."""
    return shot_kind(camera_direction) or "medium"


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


def generate_talking_head() -> Image.Image:
    """A presenter talking to camera across a desk (issue #325)."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)
    center_x = IMAGE_WIDTH // 2

    # A shelf behind, so it reads as a room
    draw.rectangle([60, 90, 220, 100], fill=GUIDE_COLOR)
    draw.rectangle([420, 120, 580, 130], fill=GUIDE_COLOR)

    head_radius = 48
    head_y = 130
    draw.ellipse([center_x - head_radius, head_y - head_radius,
                  center_x + head_radius, head_y + head_radius], fill=FIGURE_COLOR)
    draw.rectangle([center_x - 110, head_y + head_radius + 4,
                    center_x + 110, IMAGE_HEIGHT], fill=FIGURE_COLOR)

    # The desk in front
    draw.rectangle([0, IMAGE_HEIGHT - 50, IMAGE_WIDTH, IMAGE_HEIGHT], fill=GUIDE_COLOR)
    return img


def generate_screen_recording() -> Image.Image:
    """A window on a screen with a pointer (issue #325)."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    # Window with a title bar and three dots
    draw.rectangle([60, 40, 580, 320], fill=FIGURE_COLOR)
    draw.rectangle([60, 40, 580, 70], fill=ACCENT_COLOR)
    for i in range(3):
        x = 80 + i * 22
        draw.ellipse([x - 6, 49, x + 6, 61], fill=GUIDE_COLOR)

    # A sidebar and lines of code or text
    draw.rectangle([60, 70, 170, 320], fill=ACCENT_COLOR)
    for row, width in enumerate([300, 240, 340, 180, 280, 220, 320]):
        y = 95 + row * 30
        draw.rectangle([195, y, 195 + width, y + 10], fill=GUIDE_COLOR)

    # Pointer
    draw.polygon([(430, 200), (430, 250), (443, 238), (455, 262), (464, 257), (452, 234), (470, 232)],
                 fill=(90, 90, 90))
    return img


def generate_broll() -> Image.Image:
    """Things on a bench with nobody in shot (issue #325)."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), BACKGROUND_COLOR)
    draw = ImageDraw.Draw(img)

    bench_y = IMAGE_HEIGHT - 110
    draw.rectangle([0, bench_y, IMAGE_WIDTH, IMAGE_HEIGHT], fill=ACCENT_COLOR)

    # A box, a board and a reel of wire
    draw.rectangle([90, bench_y - 120, 230, bench_y + 10], fill=FIGURE_COLOR)
    draw.rectangle([280, bench_y - 30, 430, bench_y + 30], fill=FIGURE_COLOR)
    for col in range(5):
        x = 295 + col * 26
        draw.rectangle([x, bench_y - 22, x + 14, bench_y - 10], fill=GUIDE_COLOR)
    draw.ellipse([470, bench_y - 80, 570, bench_y + 20], fill=FIGURE_COLOR)
    draw.ellipse([505, bench_y - 45, 535, bench_y - 15], fill=GUIDE_COLOR)

    # Film-strip marks: this shot covers what is said
    for x in range(20, IMAGE_WIDTH, 40):
        draw.rectangle([x, 10, x + 18, 22], fill=GUIDE_COLOR)
    return img


def generate_top_down() -> Image.Image:
    """Looking straight down on a bench, hands at work (issue #325)."""
    img = Image.new('RGB', (IMAGE_WIDTH, IMAGE_HEIGHT), ACCENT_COLOR)
    draw = ImageDraw.Draw(img)

    # Cutting mat with a grid
    draw.rectangle([90, 30, 550, 330], fill=BACKGROUND_COLOR)
    for x in range(90, 551, 46):
        draw.line([x, 30, x, 330], fill=GUIDE_COLOR)
    for y in range(30, 331, 50):
        draw.line([90, y, 550, y], fill=GUIDE_COLOR)

    # A board with parts on it
    draw.rectangle([230, 110, 410, 230], fill=FIGURE_COLOR)
    for col in range(4):
        x = 250 + col * 40
        draw.rectangle([x, 130, x + 22, 150], fill=GUIDE_COLOR)
    draw.rectangle([270, 175, 370, 205], fill=GUIDE_COLOR)

    # Two hands coming in from the bottom
    draw.ellipse([130, 250, 230, 380], fill=FIGURE_COLOR)
    draw.ellipse([410, 250, 510, 380], fill=FIGURE_COLOR)
    return img


# Mapping of shot types to generator functions
SHOT_GENERATORS = {
    "talking_head": generate_talking_head,
    "screen_recording": generate_screen_recording,
    "broll": generate_broll,
    "top_down": generate_top_down,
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
    return placeholder_for_shot_type(normalize_shot_type(camera_direction))


@lru_cache(maxsize=32)
def placeholder_for_shot_type(shot_type: str) -> bytes:
    """
    The placeholder PNG for one of the eleven shot types, drawn once per
    process: the image route needs no login, so it shouldn't cost a render per
    request (#62), and an FCPXML export asks for one per card.
    """
    generator = SHOT_GENERATORS.get(shot_type, generate_medium_shot)
    logger.debug("Drawing the %s placeholder", shot_type)

    img = generator()

    # Convert to bytes
    buffer = io.BytesIO()
    img.save(buffer, format='PNG')
    buffer.seek(0)

    return buffer.getvalue()


def get_available_shot_types() -> list:
    """Return list of available shot types."""
    return list(SHOT_GENERATORS.keys())
