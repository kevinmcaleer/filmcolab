"""
The coach (epic #636, issues #626 and #627): a review of a project's script
by the model on the calling person's own key. Notes are pinned to the lines
they quote, as review findings (issue #457), with an overall score.

The rubric below is FilmColab's own wording of general video craft. A
channel's own rules are the lines of "My rules" on its channel profile (the
profile's `notes`). Every request to the model carries both, with the
creative direction (locked fields stated as fixed) and, once there are
published videos, the channel's learnings as evidence (issue #627).
"""
import json
import logging
from dataclasses import dataclass
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import Comment, ImpactScore, Storyboard, User
from app.services import ai_gateway, performance, script_checks
from app.services.creative_direction import LABELS, agent_context

logger = logging.getLogger(__name__)

COACH = "Stanley"   # the coach's name, as people see it on a note
EARLIER_NAMES = ("Coach",)   # what it signed reviews as before it had one
NAMES = (COACH,) + EARLIER_NAMES
AGENT = "agent"
TASK = "script_review"
MAX_NOTES = 15
EXPECTED_OUTPUT_TOKENS = 3000
PASS_MARK = 70

# (key, name, what the coach checks, weight in the overall score; 0 means notes only)
RUBRIC = (
    ("hook", "Hook", "The first 30 seconds show or say what this video is, before any greeting or housekeeping.", 3),
    ("promise", "Promise", "One clear thing the viewer will get by the end, said early and kept.", 0),
    ("structure", "Structure", "Sections in an order a newcomer can follow, each with a reason to keep watching.", 2),
    ("pacing", "Pacing", "No stretch where nothing new happens; tangents and repeats are cut or moved.", 0),
    ("clarity", "Clarity", "Plain words for this audience; every term a newcomer would not know is explained.", 2),
    ("payoff", "Payoff", "The moment the video promised is shown, given room, and has some tension before it.", 2),
    ("ending", "Ending", "The video ends on one next step, not a fade-out or a list of asks.", 1),
)
CATEGORIES = tuple(item[0] for item in RUBRIC)
SCORED = tuple(item for item in RUBRIC if item[3])
SEVERITIES = ("high", "medium", "low")

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "scores": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": [item[0] for item in SCORED]},
                    "score": {"type": "integer"},
                },
                "required": ["category", "score"],
                "additionalProperties": False,
            },
        },
        "notes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "quote": {"type": "string"},
                    "category": {"type": "string", "enum": list(CATEGORIES)},
                    "severity": {"type": "string", "enum": list(SEVERITIES)},
                    "note": {"type": "string"},
                    "suggestion": {"type": "string"},
                    "rule": {"type": "integer"},
                },
                "required": ["quote", "category", "severity", "note", "suggestion", "rule"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["summary", "scores", "notes"],
    "additionalProperties": False,
}

TONE_LINES = {
    "gentle": "Be kind and encouraging: say what works before what to change.",
    "direct": "Be direct and brief: say what to change and why, without padding.",
}

SYSTEM = """You are Stanley, a video coach inside FilmColab, a tool creators use to write, shoot and publish videos. \
You review one script and help its creator make the best video they can.

The script is in a markdown format: lines starting with // are the creator's own notes and are never spoken; \
### starts a section; a line starting with ! starts a shot and names its type; other lines are what is said or done.

Judge the script against this rubric:
{rubric}
and against the channel's own rules, when the creator has written any.

How to write notes:
- Write between 3 and {max_notes} notes, the most useful first. A script that is already good gets few.
- Each note is about one place. Copy the exact words of one spoken line it is about into "quote", unchanged, so the note \
can be pinned to that line. Never quote a // line, a ### heading or a ! shot line.
- "note" is one or two plain sentences to the creator: what a viewer will feel here and what to do about it.
- "suggestion" is a rewrite of the quoted line the creator could use as it stands, in their voice, or an empty string \
when the fix is to cut or move the line.
- "severity" is high for something that will lose viewers, medium for something worth fixing, low for polish.
- "category" is the rubric item the note is about. When the note is there because the script breaks one of the \
channel's own rules, also put that rule's number in "rule"; otherwise "rule" is 0. Rules count from 1.
- Honour the creative direction and the channel's rules below. Never suggest changing a locked field.
- Channel learnings, when given, are evidence from the creator's own published videos. A note may cite them, \
saying what they show, but only where they have enough videos behind them.
- Do not invent facts about the build, the product or the channel. Do not praise for its own sake.
- No exclamation marks and no emoji.
- Give each scored rubric item a score from 0 to 10, and a "summary" of one or two sentences that says the single most \
important change.
{tone}"""


ANSWER_TASK = "comment_answer"
ANSWER_SCHEMA = {
    "type": "object",
    "properties": {"answer": {"type": "string"}, "suggestion": {"type": "string"}},
    "required": ["answer", "suggestion"],
    "additionalProperties": False,
}
MAX_ANSWER_CHARACTERS = 2000

ANSWER_SYSTEM = """You are Stanley, a video coach inside FilmColab, a tool creators use to write, shoot and publish videos. \
A creator has left a comment on their script, often a question to themselves or a note of something to sort out, \
and has asked you to help settle it.

The script is in a markdown format: lines starting with // are the creator's own notes and are never spoken; \
### starts a section; a line starting with ! starts a shot and names its type; other lines are what is said or done.

What you look for in a script:
{rubric}

How to answer:
- "answer" is your reply in the thread: two to four plain sentences that settle the comment. Take a position and say \
why, from what a viewer of this video will feel. If the comment cannot be settled from the script, say what the \
creator needs to decide or check.
- "suggestion" is a rewrite of the pinned words that the creator could use as it stands, in their voice, when changing \
those words is the way to settle the comment. Otherwise it is an empty string. It replaces the pinned words exactly, \
so it must read well in their place. Never put a // note, a ### heading or a ! shot line in it.
- Answer the latest comment in the thread. Earlier replies, yours included, are context: do not repeat them.
- Honour the creative direction and the channel's rules. Never suggest changing a locked field.
- Do not invent facts about the build, the product or the channel. Do not praise for its own sake.
- No exclamation marks and no emoji.
{tone}"""


@dataclass
class Review:
    findings: list
    score: ImpactScore
    model: str
    model_label: str
    cost_microdollars: int


def rubric_list() -> List[dict]:
    return [{"key": key, "name": name, "checks": checks} for key, name, checks, _ in RUBRIC]


def _rubric_text() -> str:
    return "\n".join(f"- {key} ({name}): {checks}" for key, name, checks, _ in RUBRIC)


def system_prompt(tone: str) -> str:
    return SYSTEM.format(rubric=_rubric_text(), max_notes=MAX_NOTES, tone=TONE_LINES.get(tone, TONE_LINES["direct"]))


def channel_rules(context: dict) -> List[str]:
    """The channel's own rules: one per line of "My rules" on the channel profile (its notes)."""
    notes = (context.get("channel_profile") or {}).get("notes") or ""
    return [line.strip(" -•\t") for line in notes.splitlines() if line.strip(" -•\t")]


def coach_context(db: Session, storyboard: Storyboard) -> dict:
    """What an agent is given, plus the owner's channel learnings when there are any (issue #627)."""
    context = agent_context(db, storyboard)
    owner = storyboard.owner
    context["learnings"] = performance.learnings_for(db, owner) if owner else None
    return context


def _locked_lines(context: dict) -> List[str]:
    """Each locked field with its value, so the model reads it as fixed rather than as a name."""
    values = context.get("creative_direction") or {}
    lines = []
    for name in context.get("locked") or []:
        value = values.get(name)
        shown = " / ".join(value) if isinstance(value, list) else value
        lines.append(f"- {LABELS.get(name, name)}: {shown}" if shown else f"- {LABELS.get(name, name)} (not filled in)")
    return lines


def review_prompt(storyboard: Storyboard, context: dict) -> str:
    """What the model is given: the project, its direction, the channel's rules and learnings, then the script."""
    locked = set(context.get("locked") or [])
    direction = {name: value for name, value in (context.get("creative_direction") or {}).items()
                 if value and name not in locked}
    profile = {name: value for name, value in (context.get("channel_profile") or {}).items()
               if value and name != "notes"}
    parts = [f"Project title: {storyboard.title}"]
    if locked:
        parts.append("Fixed for this video (locked by the creator: work with these, never suggest changing them):\n"
                     + "\n".join(_locked_lines(context)))
    if direction:
        parts.append("Creative direction for this video:\n" + json.dumps(direction, indent=2, default=str))
    if profile:
        parts.append("Channel profile:\n" + json.dumps(profile, indent=2, default=str))
    rules = channel_rules(context)
    if rules:
        parts.append("The channel's own rules, numbered:\n"
                     + "\n".join(f"{number}. {rule}" for number, rule in enumerate(rules, 1)))
    if context.get("learnings"):
        parts.append("Channel learnings (evidence from the creator's published videos):\n<learnings>\n"
                     + context["learnings"] + "\n</learnings>")
    parts.append("The script:\n<script>\n" + (storyboard.script_markdown or "") + "\n</script>")
    return "\n\n".join(parts)


def _score_of(scores: List[dict], key: str) -> Optional[int]:
    for item in scores:
        if item.get("category") == key and isinstance(item.get("score"), int):
            return max(0, min(10, item["score"]))
    return None


def dimensions_from(scores: List[dict]) -> List[dict]:
    """The scored rubric items the model answered, in rubric order, with their weights."""
    rows = []
    for key, name, _, weight in SCORED:
        score = _score_of(scores, key)
        if score is not None:
            rows.append({"name": name, "score": score, "weight": weight, "note": None})
    return rows


def overall_of(dimensions: List[dict]) -> Optional[int]:
    weight = sum(row["weight"] for row in dimensions)
    if not weight:
        return None
    return round(10 * sum(row["score"] * row["weight"] for row in dimensions) / weight)


def verdict_of(overall: Optional[int], notes: List[dict]) -> str:
    """Revise while the score is under the pass mark or a note would lose viewers."""
    if overall is not None and overall < PASS_MARK:
        return "revise"
    return "revise" if any(note["severity"] == "high" for note in notes) else "ship"


def rule_of(item: dict, rules: List[str]) -> Optional[str]:
    """The channel rule a note says it came from, by its number, as the rule reads now."""
    number = item.get("rule")
    if isinstance(number, bool) or not isinstance(number, int) or not 1 <= number <= len(rules):
        return None
    return rules[number - 1]


def notes_from(items: List[dict], rules: Optional[List[str]] = None) -> List[dict]:
    """The model's notes as findings, dropping any that are empty or malformed."""
    rules = rules or []
    notes = []
    for item in items[:MAX_NOTES]:
        text = (item.get("note") or "").strip()
        if not text or item.get("category") not in CATEGORIES:
            continue
        severity = item.get("severity") if item.get("severity") in SEVERITIES else "medium"
        notes.append({"quote": (item.get("quote") or "").strip(), "finding": text, "severity": severity,
                      "category": item["category"], "suggestion": (item.get("suggestion") or "").strip() or None,
                      "rule": rule_of(item, rules)})
    return notes


def estimate(db: Session, storyboard: Storyboard, user: User) -> dict:
    """Which model a review would use and about what it would cost. Raises AiNotConnected."""
    choice = ai_gateway.choice_for(db, user, "deep")
    tone = ai_gateway.settings_of(db, user.id).tone
    prompt = review_prompt(storyboard, coach_context(db, storyboard))
    return {"provider": choice.provider, "model": choice.model,
            "model_label": ai_gateway.catalog.label_of(choice.provider, choice.model),
            "estimate_microdollars": ai_gateway.estimate_microdollars(choice, system_prompt(tone), prompt,
                                                                      EXPECTED_OUTPUT_TOKENS)}


def last_review(db: Session, storyboard: Storyboard) -> Optional[dict]:
    """The coach's latest review of this project, and whether the script has changed since."""
    score = db.query(ImpactScore).filter(ImpactScore.storyboard_id == storyboard.id, ImpactScore.written_by.in_(NAMES),
                                         ImpactScore.written_source == AGENT) \
        .order_by(ImpactScore.created_at.desc(), ImpactScore.id.desc()).first()
    if score is None:
        return None
    reviewed = next((finding.script_saved_at for finding in script_checks.findings_of(db, storyboard.id)
                     if finding.written_by in NAMES and finding.created_at == score.created_at), None)
    saved = storyboard.script_saved_at
    stale = bool(saved and reviewed and saved > reviewed)
    return {"at": score.created_at, "model": score.written_model, "script_changed": stale}


async def review_script(db: Session, storyboard: Storyboard, user: User) -> Review:
    """
    Run a review with the calling person's key and store it: notes as a new
    pass of review findings, and the score. The score is advice: unlike an
    agent's, its Revise does not hold the Publish steps. Raises what the
    gateway raises.
    """
    tone = ai_gateway.settings_of(db, user.id).tone
    context = coach_context(db, storyboard)
    prompt = review_prompt(storyboard, context)
    result = await ai_gateway.complete(db, user, TASK, system_prompt(tone), prompt, SCHEMA, tier="deep",
                                       storyboard_id=storyboard.id)
    notes = notes_from(result.data.get("notes") or [], channel_rules(context))
    dimensions = dimensions_from(result.data.get("scores") or [])
    overall = overall_of(dimensions)
    findings = script_checks.add_findings(db, storyboard, "review", notes, COACH, AGENT, model=result.model_label)
    score = script_checks.set_score(db, storyboard, verdict_of(overall, notes), overall, dimensions,
                                    result.data.get("summary"), COACH, AGENT, model=result.model_label,
                                    advisory=True)
    if findings:
        # One moment for the pass, so the review and its notes can be matched later
        score.created_at = findings[0].created_at
        db.commit()
    logger.info("Coach reviewed storyboard %s for user %s: %s notes", storyboard.id, user.id, len(findings))
    return Review(findings, score, result.model, result.model_label, result.cost_microdollars)


def answer_system_prompt(tone: str) -> str:
    return ANSWER_SYSTEM.format(rubric=_rubric_text(), tone=TONE_LINES.get(tone, TONE_LINES["direct"]))


def pinned_words(storyboard: Storyboard, thread: Comment) -> str:
    """The words a thread is pinned to, when they are still in the script as quoted."""
    quote = (thread.quote or "").strip()
    return quote if quote and quote in (storyboard.script_markdown or "") else ""


def answer_prompt(storyboard: Storyboard, context: dict, thread: Comment) -> str:
    """The review's picture of the project, then where the thread is pinned and what was said in it."""
    pinned = pinned_words(storyboard, thread)
    said = []
    for comment in [thread, *thread.replies]:
        if comment.ai_model:
            rewrite = f" (You offered this rewrite: {comment.suggestion})" if comment.suggestion else ""
            said.append(f"You, earlier: {comment.content}{rewrite}")
        else:
            said.append(f"{comment.user.username if comment.user else 'Someone'}: {comment.content}")
    where = (f"The comment is pinned to these words of the script:\n<pinned>\n{pinned}\n</pinned>" if pinned
             else "The comment is on the whole project, not on one place in the script, so give no rewrite.")
    return "\n\n".join([review_prompt(storyboard, context), where,
                        "The thread, oldest first:\n<thread>\n" + "\n".join(said) + "\n</thread>"])


async def answer_comment(db: Session, storyboard: Storyboard, thread: Comment, user: User) -> Comment:
    """
    Answer a comment thread with the calling person's key and add the answer
    to the thread as a reply. The reply belongs to the person who asked and
    carries the model's name. Raises what the gateway raises.
    """
    tone = ai_gateway.settings_of(db, user.id).tone
    prompt = answer_prompt(storyboard, coach_context(db, storyboard), thread)
    result = await ai_gateway.complete(db, user, ANSWER_TASK, answer_system_prompt(tone), prompt, ANSWER_SCHEMA,
                                       tier="deep", storyboard_id=storyboard.id)
    answer = str(result.data.get("answer") or "").strip()[:MAX_ANSWER_CHARACTERS]
    suggestion = str(result.data.get("suggestion") or "").strip()[:MAX_ANSWER_CHARACTERS]
    if not answer:
        raise ai_gateway.ProviderError(result.provider, "failed")
    reply = Comment(storyboard_id=storyboard.id, user_id=user.id, parent_id=thread.id, content=answer,
                    ai_model=result.model_label,
                    suggestion=suggestion if suggestion and pinned_words(storyboard, thread) else None)
    db.add(reply)
    db.commit()
    db.refresh(reply)
    logger.info("Coach answered comment %s on storyboard %s for user %s", thread.id, storyboard.id, user.id)
    return reply


CHAT_TASK = "coach_chat"
CHAT_SCHEMA = {
    "type": "object",
    "properties": {"answer": {"type": "string"}, "script": {"type": "string"}},
    "required": ["answer", "script"],
    "additionalProperties": False,
}
MAX_CHAT_TURNS = 20
MAX_CHAT_CHARACTERS = 4000
CHAT_SPEAKERS = {"you": "The creator", "coach": "You"}

CHAT_SYSTEM = """You are Stanley, a video coach inside FilmColab, a tool creators use to write, shoot and publish videos. \
The creator is talking to you in a chat beside their script. They may ask for advice, ideas, or for new lines to add.

The script is in a markdown format: lines starting with // are the creator's own notes and are never spoken; \
### starts a section; a line starting with ! starts a shot and names its type, such as ! TALKING HEAD or ! CLOSE UP; \
other lines are what is said or done.

What you look for in a script:
{rubric}

How to answer:
- "answer" is your reply in the chat: plain sentences, short enough to read beside the script. Answer the creator's \
latest message. Earlier messages are context: do not repeat them.
- "script" is text the creator could drop into their script as it stands, in their voice and in the script's format, \
when they ask for lines, a new section, an opening, an ending or a rewrite. It is added where their cursor is, so \
write only the new lines, never the whole script. Otherwise it is an empty string. When there is script text, \
"answer" says in a sentence what it is and where it fits.
- When the creator has selected words, they are usually asking about those words.
- Honour the creative direction and the channel's rules. Never suggest changing a locked field.
- Do not invent facts about the build, the product or the channel. If you need a fact only the creator knows, \
ask for it, or leave a // note in the script text saying what to fill in.
- No exclamation marks and no emoji.
{tone}"""


@dataclass
class ChatAnswer:
    answer: str
    script: str
    model_label: str
    cost_microdollars: int


def chat_system_prompt(tone: str) -> str:
    return CHAT_SYSTEM.format(rubric=_rubric_text(), tone=TONE_LINES.get(tone, TONE_LINES["direct"]))


def chat_turns(messages: List[dict]) -> List[dict]:
    """The chat so far, newest kept: each turn's speaker and its words, trimmed to size."""
    turns = []
    for message in messages[-MAX_CHAT_TURNS:]:
        text = str(message.get("text") or "").strip()[:MAX_CHAT_CHARACTERS]
        if text and message.get("role") in CHAT_SPEAKERS:
            turns.append({"role": message["role"], "text": text})
    return turns


def chat_prompt(storyboard: Storyboard, context: dict, turns: List[dict], section: str = "",
                selection: str = "") -> str:
    """The review's picture of the project, where the creator is in the script, then the chat."""
    parts = [review_prompt(storyboard, context)]
    section = (section or "").strip()[:200]
    selection = (selection or "").strip()[:MAX_CHAT_CHARACTERS]
    parts.append(f"The creator's cursor is in the section: {section}" if section
                 else "The creator's cursor is before the first section.")
    if selection:
        parts.append(f"The creator has selected these words:\n<selected>\n{selection}\n</selected>")
    said = "\n".join(f"{CHAT_SPEAKERS[turn['role']]}: {turn['text']}" for turn in turns)
    parts.append("The chat, oldest first:\n<chat>\n" + said + "\n</chat>")
    return "\n\n".join(parts)


async def chat(db: Session, storyboard: Storyboard, user: User, messages: List[dict], section: str = "",
               selection: str = "") -> ChatAnswer:
    """
    Answer the creator's latest chat message with the calling person's key.
    Nothing is stored but the usage: the chat lives in the browser. Raises
    ValueError when the latest message is not the creator's, and what the
    gateway raises.
    """
    turns = chat_turns(messages)
    if not turns or turns[-1]["role"] != "you":
        raise ValueError("The last message must be the creator's.")
    tone = ai_gateway.settings_of(db, user.id).tone
    prompt = chat_prompt(storyboard, coach_context(db, storyboard), turns, section, selection)
    result = await ai_gateway.complete(db, user, CHAT_TASK, chat_system_prompt(tone), prompt, CHAT_SCHEMA,
                                       tier="deep", storyboard_id=storyboard.id)
    db.commit()   # the usage is kept whatever came back
    answer = str(result.data.get("answer") or "").strip()[:MAX_CHAT_CHARACTERS]
    script = str(result.data.get("script") or "").strip("\n")[:MAX_CHAT_CHARACTERS]
    if not answer and not script:
        raise ai_gateway.ProviderError(result.provider, "failed")
    logger.info("Coach chatted on storyboard %s for user %s", storyboard.id, user.id)
    return ChatAnswer(answer, script, result.model_label, result.cost_microdollars)
