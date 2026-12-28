"""
The best take by delivery (issue #679, epic #674). The Footage tab keeps the
last complete take of each line. For a line said more than once, the person's
own AI model compares the takes by what the Mac heard (stumbles, filler words,
pauses and pace) and says which one to keep and why. It is only a suggestion:
the editor chooses which picks to use, and a take chosen by hand stays.
"""
import logging
from dataclasses import dataclass
from typing import List

from sqlalchemy.orm import Session

from app.models import Storyboard, User
from app.services import ai_gateway
from app.services.footage_story import _short

logger = logging.getLogger(__name__)

TASK = "footage_takes"
MAX_LINES = 40
MAX_TAKES = 8
MAX_LINE = 600
MAX_WORDS = 1200
MAX_WHY = 300

SCHEMA = {
    "type": "object",
    "properties": {
        "picks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "line": {"type": "integer"},
                    "take": {"type": "integer"},
                    "why": {"type": "string"},
                },
                "required": ["line", "take", "why"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["picks"],
    "additionalProperties": False,
}

SYSTEM = """You help a YouTube creator choose the best take of each line they said more than once. For each \
line you get the script line, then each take: the clip it is in, its length, its pace in words a second, and the \
words heard (from on-device speech recognition, so expect misheard words), with pauses longer than half a second \
shown as (pause 1.2s).

Pick the take that will sound best in the video: says the whole line, no stumbles or restarts, few filler words \
(um, uh, like, you know), no long pauses mid-sentence, and a natural, lively pace. When takes are equally good, \
prefer the later one. Answer for every line with its number, the number of the take to keep, and why in one short \
plain line, such as "No stumble and a steadier pace than take 2". No exclamation marks and no emoji."""


@dataclass
class Pick:
    line: int
    take: int
    why: str

    def as_dict(self) -> dict:
        return {"line": self.line, "take": self.take, "why": self.why}


@dataclass
class Picks:
    picks: List[Pick]
    model_label: str
    cost_microdollars: int


def takes_prompt(storyboard: Storyboard, lines: List[dict]) -> str:
    parts = [f"The video: {_short(storyboard.title, 200)}"]
    for line_number, line in enumerate(lines, start=1):
        parts.append(f"\nLine {line_number}: {_short(line.get('line'), MAX_LINE)}")
        for take_number, take in enumerate(line.get("takes") or [], start=1):
            parts.append(f"  Take {take_number}: {_short(take.get('clip'), 120)}, {float(take.get('seconds') or 0):.1f} s, "
                         f"{float(take.get('rate') or 0):.1f} words a second\n"
                         f"    <words>{_short(take.get('words'), MAX_WORDS)}</words>")
    return "\n".join(parts)


def picks_from(data: dict, lines: List[dict]) -> List[Pick]:
    """One pick a line at most, with line and take numbers in range; numbers are 1-based as asked."""
    picks = {}
    for item in data.get("picks") or []:
        if not isinstance(item, dict):
            continue
        try:
            line, take = int(item.get("line")), int(item.get("take"))
        except (TypeError, ValueError):
            continue
        if not 1 <= line <= len(lines) or line in picks:
            continue
        if not 1 <= take <= len(lines[line - 1].get("takes") or []):
            continue
        picks[line] = Pick(line - 1, take - 1, _short(item.get("why"), MAX_WHY))
    return [picks[line] for line in sorted(picks)]


async def best_takes(db: Session, storyboard: Storyboard, user: User, lines: List[dict]) -> Picks:
    """Ask the caller's quick model for the best take of each line. Raises ValueError and what the gateway raises."""
    if not lines:
        raise ValueError("No lines to compare.")
    if len(lines) > MAX_LINES:
        raise ValueError(f"At most {MAX_LINES} lines at a time.")
    if any(len(line.get("takes") or []) < 2 for line in lines):
        raise ValueError("Each line needs at least two takes.")
    result = await ai_gateway.complete(db, user, TASK, SYSTEM, takes_prompt(storyboard, lines), SCHEMA,
                                       tier="quick", storyboard_id=storyboard.id)
    db.commit()   # the usage is kept whatever came back
    picks = picks_from(result.data, lines)
    if not picks:
        raise ai_gateway.ProviderError(result.provider, "failed")
    logger.info("Best takes for %s lines on storyboard %s for user %s", len(lines), storyboard.id, user.id)
    return Picks(picks, result.model_label, result.cost_microdollars)
