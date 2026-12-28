"""
A story drafted from the footage (issue #680, epic #674): for a video filmed
without a script, the person's own AI model reads what the Final Cut panel
heard and saw in each clip and suggests scenes, each with a story beat and the
parts of clips ("selects") that tell it, in story order.

Nothing is written until the editor has looked the draft over in the panel and
kept what they want. Then the kept scenes become script sections: each select a
shot, with what is said in it as the shot's words (so the Footage tab's matcher
finds it again as a take) and a `// Clip:` line naming the clip and the part
used (so silent B-roll is filed and the rough cut uses only that part).
"""
import logging
import re
from dataclasses import dataclass
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import Storyboard, User
from app.services import ai_gateway
from app.services.script_sync import storyboard_markdown, write_script
from app.services.script_versions import save_script

logger = logging.getLogger(__name__)

TASK = "footage_story"
MAX_CLIPS = 60
MAX_TRANSCRIPT = 3000
MAX_SUMMARY = 200
MAX_NAME = 200
MAX_SCENES = 20
MAX_SELECTS = 12
MAX_TITLE = 120
MAX_TEXT = 1500
EXPECTED_OUTPUT_TOKENS = 3000

# The story shapes of the script's Story panel (app/static/js/story_beats.js,
# STORY_SHAPES): a test keeps the two lists the same.
SHAPES = [
    {"id": "problem", "name": "Problem, attempt, setback, fix",
     "beats": ["Hook", "Stakes", "Setback", "Turning point", "Payoff"]},
    {"id": "third-time", "name": "Third time lucky",
     "beats": ["The goal", "First try", "Second try", "What changed", "It works"]},
    {"id": "before-after", "name": "Before and after", "beats": ["After", "Before", "The change", "How", "Payoff"]},
    {"id": "how-it-works", "name": "How it works",
     "beats": ["The whole thing", "Take it apart", "The clever part", "Back together", "Try it"]},
    {"id": "question", "name": "Question and answer",
     "beats": ["Question", "First answer", "Better answer", "Real answer"]},
    {"id": "myth", "name": "Myth or fact",
     "beats": ["The claim", "Why we believe it", "The test", "The result", "What is true"]},
    {"id": "head-to-head", "name": "Head to head",
     "beats": ["The contenders", "The tests", "Round by round", "The surprise", "Verdict"]},
    {"id": "clock", "name": "Against the clock",
     "beats": ["The dare", "The rules", "Halfway check", "Final push", "The buzzer"]},
    {"id": "three-acts", "name": "Three acts",
     "beats": ["Set-up", "Inciting moment", "Midpoint", "Crisis", "Resolution"]},
    {"id": "there-and-back", "name": "There and back",
     "beats": ["Setting off", "First obstacle", "Low point", "Arrival", "Coming home"]},
    {"id": "reveal", "name": "The big reveal", "beats": ["Tease", "Hints", "False lead", "Reveal", "What it means"]},
    {"id": "got-wrong", "name": "What I got wrong",
     "beats": ["What I believed", "The mistake", "The cost", "The lesson", "Do this instead"]},
]
SHAPE_IDS = [shape["id"] for shape in SHAPES]

SCHEMA = {
    "type": "object",
    "properties": {
        "shape": {"type": "string"},
        "scenes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "beat": {"type": "string"},
                    "purpose": {"type": "string"},
                    "selects": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "clip": {"type": "integer"},
                                "start": {"type": "number"},
                                "end": {"type": "number"},
                                "title": {"type": "string"},
                                "words": {"type": "string"},
                                "why": {"type": "string"},
                            },
                            "required": ["clip", "start", "end", "title", "words", "why"],
                            "additionalProperties": False,
                        },
                    },
                },
                "required": ["title", "beat", "purpose", "selects"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["shape", "scenes"],
    "additionalProperties": False,
}

SYSTEM = """You are a story editor helping a YouTube creator who filmed a video without a script, often a \
build log. You get every clip they filmed, in the order filmed: its name, length, a one-line summary, and what \
is said in it with times in seconds (from on-device speech recognition, so expect misheard words). Clips with \
no speech, such as B-roll, have only a summary of what is seen.

Draft the story of the video from this footage:
- Pick the story shape that fits the footage best from the list given, unless one is chosen for you. Use its \
beats in order. A beat may take more than one scene; a beat with no footage for it may be left out.
- For each scene: a short title (at most 6 words), its beat (one of the shape's beat names), its purpose \
(one plain line saying what the viewer gets from it), and its selects in the order they should play.
- A select is part of one clip: the clip's number, start and end in seconds within that clip, a short shot \
title (at most 6 words), the words said in that part copied from the clip's words (empty for B-roll), and why \
it is in the story (one short line).
- Prefer the best and last complete take of anything said more than once. Leave out false starts, repeats, \
dead air and anything off topic. Keep it tight: a select is usually 3 to 40 seconds.
- Put B-roll where it shows what is being talked about, as its own select just after the talking it illustrates.
- Open with a hook: the most striking moment, often the finished thing working.
- Only use clip numbers and times that exist. No exclamation marks and no emoji."""


@dataclass
class Select:
    key: str
    name: str
    start: float
    end: float
    title: str
    words: str
    why: str

    def as_dict(self) -> dict:
        return {"key": self.key, "name": self.name, "start": self.start, "end": self.end, "title": self.title,
                "words": self.words, "why": self.why}


@dataclass
class Scene:
    title: str
    beat: str
    purpose: str
    selects: List[Select]

    def as_dict(self) -> dict:
        return {"title": self.title, "beat": self.beat, "purpose": self.purpose,
                "selects": [select.as_dict() for select in self.selects]}


@dataclass
class Draft:
    shape: Optional[str]
    scenes: List[Scene]
    unused: List[str]
    model_label: str
    cost_microdollars: int


def _short(text: Optional[str], limit: int) -> str:
    words = " ".join((text or "").split())
    return words if len(words) <= limit else words[:limit - 1].rstrip() + "…"


def _one_line(text: Optional[str], limit: int) -> str:
    """Text for one script line: no line breaks, and nothing a script line would read as markup."""
    return _short(text, limit).lstrip("#!/-> ").strip()


def clock(seconds: float) -> str:
    whole = max(int(round(seconds or 0)), 0)
    return f"{whole // 60}:{whole % 60:02d}"


def exact_clock(seconds: float) -> str:
    """`m:ss`, with tenths when the time is not a whole second: `0:18.5`."""
    tenths = max(int(round(float(seconds or 0) * 10)), 0)
    whole, part = divmod(tenths, 10)
    return f"{whole // 60}:{whole % 60:02d}" + (f".{part}" if part else "")


def shape_of(shape_id: Optional[str]) -> Optional[dict]:
    return next((shape for shape in SHAPES if shape["id"] == shape_id), None)


def shapes_text(chosen: Optional[dict]) -> str:
    if chosen:
        return f"Use this story shape: {chosen['id']} ({chosen['name']}): beats {', '.join(chosen['beats'])}."
    lines = [f"- {shape['id']} ({shape['name']}): beats {', '.join(shape['beats'])}" for shape in SHAPES]
    return "Story shapes to choose from (answer with its id):\n" + "\n".join(lines)


def clips_text(clips: List[dict]) -> str:
    parts = []
    for number, clip in enumerate(clips, start=1):
        summary = _short(clip.get("summary"), MAX_SUMMARY) or "(no summary)"
        words = (clip.get("transcript") or "").strip()[:MAX_TRANSCRIPT] or "(no words heard)"
        parts.append(f"Clip {number}: {_short(clip.get('name'), MAX_NAME)} ({clock(clip.get('seconds'))}, "
                     f"{float(clip.get('seconds') or 0):.0f} seconds)\nSummary: {summary}\n<words>\n{words}\n</words>")
    return "\n\n".join(parts)


def story_prompt(storyboard: Storyboard, clips: List[dict], chosen: Optional[dict]) -> str:
    about = _short(storyboard.description, 600)
    return (f"The video: {_short(storyboard.title, 200)}\n"
            + (f"About it: {about}\n" if about else "")
            + f"\n{shapes_text(chosen)}\n\nThe clips, in the order filmed:\n\n{clips_text(clips)}")


def _number(value, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def scenes_from(data: dict, clips: List[dict]) -> List[Scene]:
    """
    The model's scenes checked against the clips: a select on a clip that was
    not sent is dropped, its times are kept inside the clip, and a scene left
    with no selects is dropped.
    """
    scenes = []
    for item in (data.get("scenes") or [])[:MAX_SCENES]:
        if not isinstance(item, dict):
            continue
        selects = []
        for raw in (item.get("selects") or [])[:MAX_SELECTS]:
            if not isinstance(raw, dict):
                continue
            try:
                number = int(raw.get("clip"))
            except (TypeError, ValueError):
                continue
            if not 1 <= number <= len(clips):
                continue
            clip = clips[number - 1]
            length = _number(clip.get("seconds"))
            start = min(max(_number(raw.get("start")), 0.0), length)
            end = min(max(_number(raw.get("end"), length), 0.0), length)
            if end - start < 0.5:
                continue
            selects.append(Select(clip["key"], _short(clip.get("name"), MAX_NAME), round(start, 2), round(end, 2),
                                  _one_line(raw.get("title"), MAX_TITLE) or "Shot",
                                  _short(raw.get("words"), MAX_TEXT), _short(raw.get("why"), 300)))
        if selects:
            scenes.append(Scene(_one_line(item.get("title"), MAX_TITLE) or "Scene",
                                _one_line(item.get("beat"), 60), _short(item.get("purpose"), 300), selects))
    return scenes


def _checked(clips: List[dict], shape_id: Optional[str]) -> Optional[dict]:
    if not clips:
        raise ValueError("No clips to read.")
    if len(clips) > MAX_CLIPS:
        raise ValueError(f"At most {MAX_CLIPS} clips at a time.")
    if shape_id and not shape_of(shape_id):
        raise ValueError("No such story shape.")
    return shape_of(shape_id)


def estimate(db: Session, storyboard: Storyboard, user: User, clips: List[dict],
             shape_id: Optional[str] = None) -> dict:
    """What a draft is likely to cost on the caller's deep model. Raises ValueError and AiNotConnected."""
    chosen = _checked(clips, shape_id)
    choice = ai_gateway.choice_for(db, user, "deep")
    cost = ai_gateway.estimate_microdollars(choice, SYSTEM, story_prompt(storyboard, clips, chosen),
                                            EXPECTED_OUTPUT_TOKENS)
    return {"estimate_microdollars": cost, "model_label": ai_gateway.catalog.label_of(choice.provider, choice.model)}


async def draft(db: Session, storyboard: Storyboard, user: User, clips: List[dict],
                shape_id: Optional[str] = None) -> Draft:
    """Ask the caller's model for a story from these clips. Raises ValueError and what the gateway raises."""
    chosen = _checked(clips, shape_id)
    result = await ai_gateway.complete(db, user, TASK, SYSTEM, story_prompt(storyboard, clips, chosen), SCHEMA,
                                       tier="deep", storyboard_id=storyboard.id)
    db.commit()   # the usage is kept whatever came back
    scenes = scenes_from(result.data, clips)
    if not scenes:
        raise ai_gateway.ProviderError(result.provider, "failed")
    used = {select.key for scene in scenes for select in scene.selects}
    shape = chosen["id"] if chosen else (result.data.get("shape") if result.data.get("shape") in SHAPE_IDS else None)
    logger.info("Story drafted from %s clips on storyboard %s for user %s: %s scenes", len(clips), storyboard.id,
                user.id, len(scenes))
    return Draft(shape, scenes, [clip["key"] for clip in clips if clip["key"] not in used],
                 result.model_label, result.cost_microdollars)


# --- Writing the kept draft into the script ----------------------------------

CLIP_NAME_UNSAFE = re.compile(r"\s+")


def clip_line(select: dict) -> str:
    """`// Clip: C0012 0:40-0:52.5`, read back by the Final Cut panel. Spaces in a name become underscores."""
    name = CLIP_NAME_UNSAFE.sub("_", (select.get("name") or "").strip()) or "clip"
    return f"// Clip: {name} {exact_clock(select.get('start'))}-{exact_clock(select.get('end'))}"


def script_for(scenes: List[dict]) -> str:
    """The kept scenes as script sections: a shot per select, B-roll where nothing is said."""
    blocks = []
    for scene in scenes:
        lines = [f"### {_one_line(scene.get('title'), MAX_TITLE) or 'Scene'}"]
        beat = _one_line(scene.get("beat"), 60)
        if beat:
            lines.append(f"// Beat: {beat}")
        purpose = _one_line(scene.get("purpose"), 300)
        if purpose:
            lines.append(f"// {purpose}")
        for select in scene.get("selects") or []:
            words = _short(select.get("words"), MAX_TEXT)
            lines += ["", "! TALKING HEAD" if words else "! B-ROLL",
                      f"## {_one_line(select.get('title'), MAX_TITLE) or 'Shot'}", clip_line(select)]
            why = _one_line(select.get("why"), 300)
            if why:
                lines.append(f"// {why}")
            if words:
                lines.append(words.lstrip("#!/>- ") or words)
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks) + "\n"


async def apply(db: Session, storyboard: Storyboard, user: User, scenes: List[dict], mode: str) -> Dict:
    """
    Write the scenes the editor kept into the project's script, after what is
    there ("append") or in its place ("replace"). The script as it was is kept
    as a version either way, so it can be brought back.
    """
    if not scenes:
        raise ValueError("Keep at least one scene.")
    story = script_for(scenes)
    current = storyboard_markdown(db, storyboard) or ""
    if storyboard.script_markdown is None:
        # A script never saved since #295 is stored first, so it is kept as a version
        save_script(db, storyboard, current, user.id)
    if mode == "replace":
        title = next((line for line in current.splitlines() if line.lower().startswith("// title:")), None)
        markdown = (title + "\n\n" if title else "") + story
    else:
        markdown = current.rstrip() + ("\n\n" if current.strip() else "") + story
    result = await write_script(db, storyboard.id, markdown, user, keep_version=True)
    logger.info("Story written to storyboard %s by user %s (%s): %s scenes", storyboard.id, user.id, mode,
                len(scenes))
    return result
