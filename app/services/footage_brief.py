"""
Footage brief (epic #674, issues #676 and #677): what the person's own AI
model makes of clips from the Final Cut panel's Footage tab. Each clip gets a
one-line summary and the scene (and shot, when clear) it seems to be about,
for footage that says none of the script's lines word for word, such as an
unscripted build log.

Only the clips' words are sent, as the panel read them on the Mac, never the
video. A clip with nothing said in it, such as silent B-roll (issue #678), can
also come with a few small stills taken from it on the Mac, so the model can
say what is seen and match it to the shots' titles, directions and notes.
Nothing is stored here but the usage: the panel keeps the answers with the
project's footage.
"""
import base64
import binascii
import logging
from dataclasses import dataclass
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import Storyboard, User
from app.services import ai_gateway
from app.services.scene_migration import get_hierarchical_cards

logger = logging.getLogger(__name__)

TASK = "footage_brief"
MAX_CLIPS = 20
MAX_TRANSCRIPT = 4000
MAX_NAME = 200
MAX_SCENE_NOTES = 600
MAX_SHOT_TEXT = 300
MAX_SUMMARY = 200
MAX_REASON = 300
EXPECTED_OUTPUT_TOKENS_PER_CLIP = 120
# Stills from silent clips (issue #678): a few per clip, small JPEGs only
MAX_FRAMES_PER_CLIP = 4
MAX_PICTURES = 32
MAX_FRAME_BYTES = 200_000
MAX_FRAME_BASE64 = (MAX_FRAME_BYTES + 2) // 3 * 4
JPEG_START = b"\xff\xd8\xff"

SCHEMA = {
    "type": "object",
    "properties": {
        "clips": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "clip": {"type": "integer"},
                    "summary": {"type": "string"},
                    "scene": {"type": "integer"},
                    "shot": {"type": "integer"},
                    "confidence": {"type": "integer"},
                    "reason": {"type": "string"},
                },
                "required": ["clip", "summary", "scene", "shot", "confidence", "reason"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["clips"],
    "additionalProperties": False,
}

SYSTEM = """You help a video editor sort their footage. The editor planned a video in FilmColab as numbered \
scenes, each with numbered shots, and has filmed clips for it. Many clips were filmed without reading the script, \
so what is said in them rarely matches the plan word for word.

For each clip you get its file name, its length and the words heard in it (from on-device speech recognition, \
so expect misheard words). Words may be missing for a clip with no speech.

For every clip, answer:
- summary: one plain line of at most 15 words saying what happens or is talked about in the clip, \
such as "Fits the left leg servo and tests its range". No "In this clip". If there are no words, say \
"No speech" and what the file name suggests, if anything.
- scene: the number of the scene the clip belongs to, or 0 when you can't tell.
- shot: the number of the shot within that scene when the clip clearly is that shot, else 0.
- confidence: 0 to 100, how sure you are of the scene. Use 70 or more only when the clip's topic plainly \
matches that scene's title, notes or shots. Use under 50 when it is a guess.
- reason: one short line saying what in the clip points to that scene.

Some clips, usually ones with no speech such as B-roll, come with a few still pictures taken from them, \
each captioned with its clip number and the time it was taken. For those clips, say in the summary what is seen, \
such as "Close-up of soldering the servo board", and match what is seen to the shots' titles, camera directions \
and notes as well as to the scenes.

Answer for every clip, using the clip numbers given. No exclamation marks and no emoji."""


@dataclass
class ClipAnswer:
    key: str
    summary: str
    scene_id: Optional[int]
    shot_id: Optional[int]
    confidence: float
    reason: str

    def as_dict(self) -> dict:
        return {"key": self.key, "summary": self.summary, "scene_id": self.scene_id, "shot_id": self.shot_id,
                "confidence": self.confidence, "reason": self.reason}


@dataclass
class Brief:
    clips: List[ClipAnswer]
    model_label: str
    cost_microdollars: int


def _short(text: Optional[str], limit: int) -> str:
    words = " ".join((text or "").split())
    return words if len(words) <= limit else words[:limit - 1].rstrip() + "…"


def plan_of(db: Session, storyboard: Storyboard) -> List[dict]:
    """The project's scenes in order, each with its shots in order, as the panel numbers them."""
    return get_hierarchical_cards(db, storyboard.id)["scenes"]


def plan_text(scenes: List[dict]) -> str:
    """The scenes and shots, numbered like the Shoot page: shot 3.2 is scene 3's second shot."""
    lines = []
    for scene_number, scene in enumerate(scenes, start=1):
        lines.append(f"Scene {scene_number}: {_short(scene.get('title'), 200) or 'Untitled'}")
        notes = _short(scene.get("markdown_content"), MAX_SCENE_NOTES)
        if notes:
            lines.append(f"  Notes: {notes}")
        for shot_number, shot in enumerate(scene.get("shots") or [], start=1):
            parts = [_short(shot.get("title"), 120) or "Untitled shot"]
            if shot.get("camera_direction"):
                parts.append(_short(shot["camera_direction"], 80))
            text = _short(shot.get("markdown_content") or shot.get("dialogue"), MAX_SHOT_TEXT)
            if text:
                parts.append(text)
            lines.append(f"  Shot {scene_number}.{shot_number}: " + " | ".join(parts))
    return "\n".join(lines) if lines else "The project has no scenes yet."


def _length(seconds: float) -> str:
    whole = max(int(round(seconds or 0)), 0)
    return f"{whole // 60}:{whole % 60:02d}"


def clips_text(clips: List[dict]) -> str:
    parts = []
    for number, clip in enumerate(clips, start=1):
        words = _short(clip.get("transcript"), MAX_TRANSCRIPT) or "(no words heard)"
        frames = len(clip.get("frames") or [])
        seen = f"\n{frames} still {'picture' if frames == 1 else 'pictures'} from it follow the clips." if frames else ""
        parts.append(f"Clip {number}: {_short(clip.get('name'), MAX_NAME)} ({_length(clip.get('seconds'))})\n"
                     f"<words>\n{words}\n</words>{seen}")
    return "\n\n".join(parts)


def check_frame(data: str) -> bool:
    """Whether a still is what the panel sends: a small JPEG, in base64."""
    if not data or len(data) > MAX_FRAME_BASE64:
        return False
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError):
        return False
    return raw.startswith(JPEG_START) and len(raw) <= MAX_FRAME_BYTES


def pictures_of(clips: List[dict]) -> List[ai_gateway.Picture]:
    """
    The clips' stills, in clip order, each captioned with its clip and time.
    Raises ValueError for too many, or for one that is not a small JPEG.
    """
    pictures = []
    for number, clip in enumerate(clips, start=1):
        frames = clip.get("frames") or []
        if len(frames) > MAX_FRAMES_PER_CLIP:
            raise ValueError(f"At most {MAX_FRAMES_PER_CLIP} pictures from a clip.")
        for frame in frames:
            if not check_frame(frame.get("jpeg") or ""):
                raise ValueError("A picture is not a small JPEG.")
            pictures.append(ai_gateway.Picture("image/jpeg", frame["jpeg"],
                                               f"Clip {number} at {_length(frame.get('seconds'))}:"))
    if len(pictures) > MAX_PICTURES:
        raise ValueError(f"At most {MAX_PICTURES} pictures at a time.")
    return pictures


def brief_prompt(storyboard: Storyboard, scenes: List[dict], clips: List[dict]) -> str:
    return (f"The video: {_short(storyboard.title, 200)}\n\n"
            f"The plan:\n{plan_text(scenes)}\n\n"
            f"The clips:\n\n{clips_text(clips)}")


def answers_from(data: dict, scenes: List[dict], clips: List[dict]) -> List[ClipAnswer]:
    """
    The model's answers checked against what was asked: one per clip at most,
    scene and shot numbers turned into card ids, anything out of range left
    out rather than trusted.
    """
    answers: Dict[int, ClipAnswer] = {}
    for item in data.get("clips") or []:
        if not isinstance(item, dict):
            continue
        try:
            number = int(item.get("clip"))
        except (TypeError, ValueError):
            continue
        if not 1 <= number <= len(clips) or number in answers:
            continue
        summary = _short(str(item.get("summary") or ""), MAX_SUMMARY)
        scene_id = shot_id = None
        try:
            scene_number, shot_number = int(item.get("scene") or 0), int(item.get("shot") or 0)
            confidence = min(max(float(item.get("confidence") or 0), 0), 100) / 100
        except (TypeError, ValueError):
            scene_number, shot_number, confidence = 0, 0, 0.0
        if 1 <= scene_number <= len(scenes):
            scene = scenes[scene_number - 1]
            scene_id = scene["id"]
            shots = scene.get("shots") or []
            if 1 <= shot_number <= len(shots):
                shot_id = shots[shot_number - 1]["id"]
        else:
            confidence = 0.0
        if not summary and scene_id is None:
            continue
        answers[number] = ClipAnswer(clips[number - 1]["key"], summary, scene_id, shot_id, round(confidence, 2),
                                     _short(str(item.get("reason") or ""), MAX_REASON))
    return [answers[number] for number in sorted(answers)]


def _checked(clips: List[dict]) -> List[ai_gateway.Picture]:
    if not clips:
        raise ValueError("No clips to read.")
    if len(clips) > MAX_CLIPS:
        raise ValueError(f"At most {MAX_CLIPS} clips at a time.")
    return pictures_of(clips)


def estimate(db: Session, storyboard: Storyboard, user: User, clips: List[dict]) -> dict:
    """
    What reading these clips is likely to cost on the caller's quick model,
    before anything is sent (issue #678). Raises ValueError as `brief` does,
    and AiNotConnected.
    """
    pictures = _checked(clips)
    choice = ai_gateway.choice_for(db, user, "quick")
    prompt = brief_prompt(storyboard, plan_of(db, storyboard), clips)
    cost = ai_gateway.estimate_microdollars(choice, SYSTEM, prompt, EXPECTED_OUTPUT_TOKENS_PER_CLIP * len(clips),
                                            pictures=len(pictures))
    return {"estimate_microdollars": cost, "pictures": len(pictures),
            "model_label": ai_gateway.catalog.label_of(choice.provider, choice.model)}


async def brief(db: Session, storyboard: Storyboard, user: User, clips: List[dict]) -> Brief:
    """
    Ask the calling person's model about these clips. Raises ValueError for
    no clips or too many, or stills that are not small JPEGs, and what the
    gateway raises.
    """
    pictures = _checked(clips)
    scenes = plan_of(db, storyboard)
    result = await ai_gateway.complete(db, user, TASK, SYSTEM, brief_prompt(storyboard, scenes, clips), SCHEMA,
                                       tier="quick", storyboard_id=storyboard.id, pictures=pictures)
    db.commit()   # the usage is kept whatever came back
    answers = answers_from(result.data, scenes, clips)
    if not answers:
        raise ai_gateway.ProviderError(result.provider, "failed")
    logger.info("Footage brief of %s clips (%s pictures) on storyboard %s for user %s", len(clips), len(pictures),
                storyboard.id, user.id)
    return Brief(answers, result.model_label, result.cost_microdollars)
