"""
Layered placeholder images, after Final Cut Pro's Placeholder generator.

A card's thumbnail is described by a PlaceholderConfig (framing, people,
figure, background, sky, camera angle and move, orientation, label) and drawn
as layers on a greyscale canvas:

    background -> sky -> figures -> foreground -> move glyph -> label

Cards without a config keep the classic one-picture-per-shot-type images in
placeholder_generator.py.
"""
import base64
import io
import json
from functools import lru_cache
from typing import List, Literal, Optional, Tuple

from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, Field

from app.services.placeholder_generator import generate_placeholder, normalize_shot_type

Framing = Literal["wide", "medium", "medium_close_up", "close_up", "extreme_close_up", "two_shot", "ots", "pov"]
Figure = Literal["neutral", "male", "female"]
Background = Literal["interior", "exterior", "studio", "none"]
Angle = Literal["eye_level", "high", "low", "aerial"]
Move = Literal["none", "pan", "tilt", "dolly", "zoom"]
Orientation = Literal["landscape", "portrait", "square"]

MAX_PEOPLE = 4
MAX_LABEL = 60


class PlaceholderConfig(BaseModel):
    """What a card's placeholder image shows."""
    framing: Framing = "medium"
    people: int = Field(1, ge=0, le=MAX_PEOPLE)
    figure: Figure = "neutral"
    background: Background = "interior"
    sky: bool = False
    angle: Angle = "eye_level"
    move: Move = "none"
    orientation: Orientation = "landscape"
    label: Optional[str] = Field(None, max_length=MAX_LABEL)


# The editor builds its controls from this, so the UI never hard-codes options
OPTION_GROUPS = [
    {"group": "Framing", "fields": [
        {"name": "framing", "label": "Framing", "type": "select", "options": [
            ["wide", "Wide"], ["medium", "Medium"], ["medium_close_up", "Medium close-up"],
            ["close_up", "Close-up"], ["extreme_close_up", "Extreme close-up"],
            ["two_shot", "Two shot"], ["ots", "Over the shoulder"], ["pov", "Point of view"],
        ]},
    ]},
    {"group": "People", "fields": [
        {"name": "people", "label": "People", "type": "number", "min": 0, "max": MAX_PEOPLE},
        {"name": "figure", "label": "Figure", "type": "select", "options": [
            ["neutral", "Neutral"], ["male", "Male"], ["female", "Female"],
        ]},
    ]},
    {"group": "Background", "fields": [
        {"name": "background", "label": "Background", "type": "select", "options": [
            ["interior", "Interior"], ["exterior", "Exterior"], ["studio", "Studio"], ["none", "None"],
        ]},
        {"name": "sky", "label": "Sky", "type": "toggle"},
    ]},
    {"group": "Camera", "fields": [
        {"name": "angle", "label": "Angle", "type": "select", "options": [
            ["eye_level", "Eye level"], ["high", "High"], ["low", "Low"], ["aerial", "Aerial"],
        ]},
        {"name": "move", "label": "Move", "type": "select", "options": [
            ["none", "None"], ["pan", "Pan"], ["tilt", "Tilt"], ["dolly", "Dolly"], ["zoom", "Zoom"],
        ]},
    ]},
    {"group": "Orientation", "fields": [
        {"name": "orientation", "label": "Orientation", "type": "select", "options": [
            ["landscape", "Landscape 16:9"], ["portrait", "Portrait 9:16"], ["square", "Square"],
        ]},
    ]},
    {"group": "Label", "fields": [
        {"name": "label", "label": "Text overlay", "type": "text", "maxlength": MAX_LABEL},
    ]},
]

SIZES = {"landscape": (640, 360), "portrait": (360, 640), "square": (480, 480)}

# Greyscale palette, like Final Cut's placeholders
CANVAS = (196, 196, 196)
FLOOR = (176, 176, 176)
WALL_DETAIL = (184, 184, 184)
SKY = (226, 226, 226)
CLOUD = (240, 240, 240)
FIGURE = (255, 255, 255)
FIGURE_EDGE = (150, 150, 150)
FOREGROUND = (120, 120, 120)
GLYPH = (90, 90, 90)
LABEL_BG = (0, 0, 0)
LABEL_FG = (255, 255, 255)

# Per framing: a standing person's height and where the top of their head
# sits, both as fractions of the frame height
FRAMING_SCALE = {
    "wide": (0.45, 0.42),
    "medium": (1.7, 0.14),
    "medium_close_up": (2.4, 0.12),
    "close_up": (3.4, 0.08),
    "extreme_close_up": (6.5, -0.25),
    "two_shot": (1.4, 0.18),
    "ots": (1.5, 0.16),
    "pov": (0.55, 0.36),
}

# Where the horizon sits for each camera angle (fraction of the frame height)
HORIZON = {"eye_level": 0.55, "high": 0.22, "low": 0.8, "aerial": None}


# ---- Defaults from a camera direction ----

SHOT_TYPE_DEFAULTS = {
    "talking_head": {"framing": "medium_close_up"},
    "screen_recording": {"framing": "wide", "people": 0, "background": "none", "label": "Screen recording"},
    "broll": {"framing": "wide", "people": 0, "label": "B-roll"},
    "top_down": {"framing": "close_up", "people": 0, "angle": "aerial", "background": "none", "label": "Top-down"},
    "wide": {"framing": "wide", "background": "exterior", "sky": True},
    "medium": {"framing": "medium"},
    "medium_close": {"framing": "medium_close_up"},
    "close": {"framing": "close_up"},
    "extreme_close": {"framing": "extreme_close_up", "background": "none"},
    "ots": {"framing": "ots", "people": 1},
    "two_shot": {"framing": "two_shot", "people": 2},
    "pov": {"framing": "pov"},
    "high_angle": {"framing": "medium", "angle": "high"},
    "low_angle": {"framing": "medium", "angle": "low"},
    "aerial": {"framing": "wide", "angle": "aerial", "background": "exterior"},
}

MOVE_TERMS = [("pan", "PAN"), ("tilt", "TILT"), ("dolly", "DOLLY"), ("dolly", "PUSH"),
              ("dolly", "TRACK"), ("zoom", "ZOOM")]


def config_from_camera_direction(camera_direction: Optional[str]) -> PlaceholderConfig:
    """A config that matches what the camera direction asks for."""
    values = dict(SHOT_TYPE_DEFAULTS[normalize_shot_type(camera_direction)])
    direction = (camera_direction or "").upper()
    for move, term in MOVE_TERMS:
        if term in direction:
            values["move"] = move
            break
    return PlaceholderConfig(**values)


# ---- Encoding for URLs ----

def encode_config(config: PlaceholderConfig) -> str:
    """Compact URL-safe form of a config, for the ?config= query parameter."""
    data = config.model_dump(exclude_defaults=True)
    return base64.urlsafe_b64encode(json.dumps(data, separators=(",", ":")).encode()).decode().rstrip("=")


def decode_config(encoded: str) -> PlaceholderConfig:
    """Inverse of encode_config; raises ValueError for anything malformed."""
    padded = encoded + "=" * (-len(encoded) % 4)
    try:
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except (ValueError, UnicodeDecodeError) as error:
        raise ValueError("config is not base64url JSON") from error
    if not isinstance(data, dict):
        raise ValueError("config must be a JSON object")
    return PlaceholderConfig(**data)


# ---- Rendering ----

def render_placeholder(config: PlaceholderConfig) -> bytes:
    """PNG bytes for a config (cached: the same config always draws the same image)."""
    return _render_cached(config.model_dump_json())


def card_placeholder(placeholder_config: Optional[dict], camera_direction: Optional[str]) -> bytes:
    """A card's thumbnail: its saved config if it has one, else the classic image."""
    if placeholder_config:
        return render_placeholder(PlaceholderConfig(**placeholder_config))
    return generate_placeholder(camera_direction)


@lru_cache(maxsize=256)
def _render_cached(config_json: str) -> bytes:
    config = PlaceholderConfig.model_validate_json(config_json)
    img = Image.new("RGB", SIZES[config.orientation], CANVAS)
    draw = ImageDraw.Draw(img)
    for layer in (draw_background, draw_sky, draw_figures, draw_foreground, draw_move_glyph, draw_label):
        layer(draw, img.size, config)
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    return buffer.getvalue()


def horizon_y(size: Tuple[int, int], config: PlaceholderConfig) -> Optional[int]:
    ratio = HORIZON[config.angle]
    return None if ratio is None else int(size[1] * ratio)


def draw_background(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    width, height = size
    if config.angle == "aerial":
        draw_aerial_ground(draw, size, config)
        return
    horizon = horizon_y(size, config)
    if config.background == "interior":
        draw.rectangle([0, horizon, width, height], fill=FLOOR)
        door_w, door_h = width // 7, int(height * 0.4)
        door_x = int(width * 0.75)
        draw.rectangle([door_x, horizon - door_h, door_x + door_w, horizon], fill=WALL_DETAIL)
        window = [int(width * 0.1), horizon - int(height * 0.35), int(width * 0.3), horizon - int(height * 0.15)]
        draw.rectangle(window, fill=SKY if config.sky else WALL_DETAIL)
    elif config.background == "exterior":
        draw.rectangle([0, horizon, width, height], fill=FLOOR)
        for i in range(-3, 4):  # a road receding to the horizon
            draw.line([(width // 2 + i * 6, horizon), (width // 2 + i * width // 3, height)], fill=WALL_DETAIL, width=2)
    elif config.background == "studio":
        draw.rectangle([0, horizon, width, height], fill=FLOOR)
        draw.ellipse([-width // 4, horizon - height // 6, width + width // 4, horizon + height // 6], fill=FLOOR)


def draw_aerial_ground(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    """Seen from above: a field crossed by paths."""
    width, height = size
    draw.rectangle([0, 0, width, height], fill=FLOOR)
    step = max(width, height) // 6
    for x in range(0, width, step):
        draw.line([(x, 0), (x + step // 2, height)], fill=WALL_DETAIL, width=2)
    for y in range(0, height, step):
        draw.line([(0, y), (width, y + step // 3)], fill=WALL_DETAIL, width=2)


def draw_sky(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    horizon = horizon_y(size, config)
    if not config.sky or horizon is None or config.background == "interior":
        return
    width, _ = size
    draw.rectangle([0, 0, width, horizon], fill=SKY)
    for cx, cy, r in ((0.2, 0.25, 0.06), (0.27, 0.22, 0.05), (0.7, 0.15, 0.05), (0.76, 0.17, 0.04)):
        x, y, radius = int(width * cx), int(horizon * cy * 2), int(width * r)
        draw.ellipse([x - radius, y - radius // 2, x + radius, y + radius // 2], fill=CLOUD)


def people_count(config: PlaceholderConfig) -> int:
    """Two shots always show two people; over-the-shoulder keeps one facing us."""
    if config.framing == "two_shot":
        return max(config.people, 2)
    return config.people


def people_x(width: int, count: int) -> List[int]:
    return [int(width * (i + 1) / (count + 1)) for i in range(count)]


def draw_figures(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    count = people_count(config)
    if count == 0:
        return
    width, height = size
    if config.angle == "aerial":
        radius = int(height * FRAMING_SCALE[config.framing][0] * 0.06)
        for x in people_x(width, count):
            draw_person_from_above(draw, x, height // 2, max(radius, 4), config.figure)
        return
    person_height, top = FRAMING_SCALE[config.framing]
    if config.angle == "high":
        person_height, top = person_height * 0.85, top + 0.06
    elif config.angle == "low":
        person_height, top = person_height * 1.1, top - 0.06
    xs = people_x(width, count)
    if config.framing == "ots":
        xs = [int(width * 0.62 + (i * width * 0.18)) for i in range(count)]
    for x in xs:
        draw_person(draw, x, int(height * top), int(height * person_height), config.figure)


# Shoulder and hip half-widths as fractions of the person's height
FIGURE_SHAPES = {"neutral": (0.13, 0.1), "male": (0.15, 0.1), "female": (0.11, 0.12)}


def draw_person(draw: ImageDraw.ImageDraw, cx: int, top: int, height: int, figure: Figure) -> None:
    """A standing silhouette: head, torso, arms and legs, `height` px tall from `top`."""
    shoulder, hip = FIGURE_SHAPES[figure]
    head_r = int(height * 0.065)
    head_cy = top + head_r
    shoulder_y = top + int(height * 0.17)
    hip_y = top + int(height * 0.52)
    feet_y = top + height
    sw, hw = int(height * shoulder), int(height * hip)

    if figure == "female":  # hair falling to the shoulders
        draw.ellipse([cx - int(head_r * 1.25), head_cy - int(head_r * 1.15),
                      cx + int(head_r * 1.25), shoulder_y + head_r // 2], fill=FIGURE, outline=FIGURE_EDGE)
    draw.rectangle([cx - head_r // 2, head_cy, cx + head_r // 2, shoulder_y], fill=FIGURE)  # neck
    draw.ellipse([cx - head_r, head_cy - head_r, cx + head_r, head_cy + head_r], fill=FIGURE, outline=FIGURE_EDGE)
    # Torso with rounded shoulders, then legs
    draw.ellipse([cx - sw, shoulder_y - head_r // 2, cx + sw, shoulder_y + head_r], fill=FIGURE)
    draw.polygon([(cx - sw, shoulder_y + head_r // 4), (cx + sw, shoulder_y + head_r // 4),
                  (cx + hw, hip_y), (cx - hw, hip_y)], fill=FIGURE)
    leg = max(hw // 2, 1)
    for side in (-1, 1):
        draw.polygon([(cx + side * hw, hip_y), (cx, hip_y), (cx + side * leg // 3, feet_y),
                      (cx + side * (leg + leg // 2), feet_y)], fill=FIGURE)
        arm_out = cx + side * (sw + head_r // 3)
        draw.polygon([(cx + side * sw, shoulder_y + head_r // 4), (arm_out, shoulder_y + head_r // 4),
                      (arm_out - side * head_r // 3, hip_y + head_r), (cx + side * (sw - head_r // 2), hip_y + head_r)],
                     fill=FIGURE, outline=FIGURE_EDGE)


def draw_person_from_above(draw: ImageDraw.ImageDraw, cx: int, cy: int, radius: int, figure: Figure) -> None:
    """Seen from above: shoulders as an ellipse around the head."""
    shoulder = int(radius * FIGURE_SHAPES[figure][0] / 0.13 * 2.2)
    draw.ellipse([cx - shoulder, cy - radius, cx + shoulder, cy + radius], fill=FIGURE, outline=FIGURE_EDGE)
    draw.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=FIGURE, outline=FIGURE_EDGE)


def draw_foreground(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    width, height = size
    if config.framing == "ots":
        # The back of the near person's head and shoulder, cut off by the frame
        draw.ellipse([-int(width * 0.15), int(height * 0.55), int(width * 0.38), int(height * 1.4)], fill=FOREGROUND)
        draw.ellipse([int(width * 0.05), int(height * 0.12), int(width * 0.3), int(height * 0.7)], fill=FOREGROUND)
    elif config.framing == "pov":
        # Our own hands reaching into the bottom of the frame
        hand_w, hand_h = int(width * 0.16), int(height * 0.22)
        for left in (int(width * 0.12), width - int(width * 0.12) - hand_w):
            draw.ellipse([left, height - hand_h, left + hand_w, height + hand_h // 3], fill=FIGURE, outline=FIGURE_EDGE)


def draw_move_glyph(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    """Camera move drawn as arrows in the bottom-right corner."""
    if config.move == "none":
        return
    width, height = size
    unit = min(width, height) // 12
    cx, cy = width - 2 * unit, height - 2 * unit - (unit if config.label else 0)
    if config.move == "pan":
        arrow(draw, (cx - unit, cy), (cx + unit, cy), unit)
        arrow(draw, (cx + unit, cy), (cx - unit, cy), unit)
    elif config.move == "tilt":
        arrow(draw, (cx, cy - unit), (cx, cy + unit), unit)
        arrow(draw, (cx, cy + unit), (cx, cy - unit), unit)
    elif config.move == "dolly":
        arrow(draw, (cx - unit, cy + unit), (cx + unit // 2, cy - unit // 2), unit)
        draw.rectangle([cx + unit // 2, cy - unit, cx + unit, cy - unit // 2], outline=GLYPH, width=2)
    elif config.move == "zoom":
        for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            arrow(draw, (cx + dx * unit, cy + dy * unit), (cx + dx * unit // 3, cy + dy * unit // 3), unit // 2)


def arrow(draw: ImageDraw.ImageDraw, start, end, unit: int) -> None:
    """A line from start to end with a triangular head at end."""
    draw.line([start, end], fill=GLYPH, width=max(unit // 5, 2))
    (x1, y1), (x2, y2) = start, end
    length = max(((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5, 1)
    ux, uy = (x2 - x1) / length, (y2 - y1) / length
    head = unit * 0.45
    draw.polygon([(x2, y2),
                  (x2 - ux * head - uy * head * 0.6, y2 - uy * head + ux * head * 0.6),
                  (x2 - ux * head + uy * head * 0.6, y2 - uy * head - ux * head * 0.6)], fill=GLYPH)


def draw_label(draw: ImageDraw.ImageDraw, size, config: PlaceholderConfig) -> None:
    """Optional text along the bottom of the frame."""
    if not config.label:
        return
    width, height = size
    font = label_font(max(height // 18, 12))
    bar = int(height * 0.12)
    draw.rectangle([0, height - bar, width, height], fill=LABEL_BG)
    draw.text((width // 2, height - bar // 2), config.label, fill=LABEL_FG, font=font, anchor="mm")


@lru_cache(maxsize=8)
def label_font(size: int) -> ImageFont.ImageFont:
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # pragma: no cover - Pillow before 10.1 has no sized default font
        return ImageFont.load_default()
