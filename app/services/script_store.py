"""
The script as typed is the project's source of truth (epic #303).

The editor's markdown is stored on the storyboard exactly as it was written.
Scene and shot cards are an index built from it. When cards change some other
way (the storyboard pane, the card dialog, the API) `merge_cards_into_script`
writes those changes back into the stored text, keeping every line of the
cards that did not change and the comments of the ones that did.
"""
import difflib
import re
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

from app.services.script_parser import (
    DEFAULT_WORDS_PER_MINUTE, CUE_COMMENT, DURATION_COMMENT, NOTE_COMMENT, PROP_COMMENT, EditorCard, card_body, card_heading,
    is_leading_shot_title, parse_editor_cards,
)

TITLE_LIMIT = 255

# True while the editor's own script is being written into cards, so the card
# handlers leave the stored text alone
_writing_script: ContextVar[bool] = ContextVar("writing_script", default=False)


@contextmanager
def writing_script():
    token = _writing_script.set(True)
    try:
        yield
    finally:
        _writing_script.reset(token)


def is_writing_script() -> bool:
    return _writing_script.get()


@dataclass
class ScriptBlock:
    """The lines of one card, from its heading to the next heading."""
    lines: List[str] = field(default_factory=list)
    card: Optional[EditorCard] = None

    @property
    def text(self) -> str:
        return "".join(self.lines)


def is_heading(lines: List[str], index: int) -> bool:
    """A line that starts a card's block: a scene heading, a shot marker, or a
    shot title written above its marker (issue #324)."""
    stripped = lines[index].strip()
    if stripped.startswith("###"):
        return True
    if stripped.startswith("!") and len(stripped) > 1:
        # A marker under its own leading title is already in the title's block
        before = index - 1
        while before >= 0 and not lines[before].strip():
            before -= 1
        return not (before >= 0 and is_leading_shot_title(lines, before))
    return is_leading_shot_title(lines, index)


def split_script(markdown: str, words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> Tuple[str, List[ScriptBlock]]:
    """The text before the first heading, and a block for each card."""
    preamble: List[str] = []
    blocks: List[ScriptBlock] = []
    raw_lines = (markdown or "").splitlines(keepends=True)
    plain = [line.rstrip("\r\n") for line in raw_lines]
    for index, line in enumerate(raw_lines):
        if is_heading(plain, index):
            blocks.append(ScriptBlock([line]))
        elif blocks:
            blocks[-1].lines.append(line)
        else:
            preamble.append(line)

    # A heading the parser makes no card from (such as an empty `###`) stays
    # with the text before it
    kept: List[ScriptBlock] = []
    for block in blocks:
        parsed = parse_editor_cards(block.text, words_per_minute)
        if parsed:
            block.card = parsed[0]
            kept.append(block)
        elif kept:
            kept[-1].lines.extend(block.lines)
        else:
            preamble.extend(block.lines)
    return "".join(preamble), kept


def _text(value) -> str:
    return (value or "").strip()


def parsed_signature(card: EditorCard) -> tuple:
    if card.type == "scene":
        return ("scene", card.title[:TITLE_LIMIT].strip().upper(), _text(card.content))
    return ("shot", card.title[:TITLE_LIMIT].strip(), _text(card.content),
            card.camera_direction or "", card.duration)


def stored_signature(card: dict) -> tuple:
    """The same fields from a card record (a flat or hierarchy dict)."""
    if card.get("card_type") == "scene":
        return ("scene", _text(card.get("title")).upper(), _text(card.get("markdown_content")))
    return ("shot", _text(card.get("title")), _text(card.get("markdown_content")),
            card.get("camera_direction") or "", card.get("duration"))


def kept_comments(block: ScriptBlock) -> List[str]:
    """`//` lines the parser does not turn into card fields."""
    return [
        line for line in block.lines
        if line.strip().startswith("//")
        and not DURATION_COMMENT.search(line)
        and not NOTE_COMMENT.match(line.strip())
        and not CUE_COMMENT.match(line.strip())
        and not PROP_COMMENT.match(line.strip())
    ]


def rewrite_block(card: dict, old: Optional[ScriptBlock]) -> str:
    """A changed or new card, with the comments of the block it replaces."""
    text = card_heading(card)
    if old is not None and card.get("card_type") != "scene" and old.lines and is_leading_shot_title(
            [line.rstrip("\n") for line in old.lines], 0):
        # Keep a title written above its marker there (issue #324)
        text = _title_first(text)
    if old is not None:
        comments = kept_comments(old)
        if comments:
            text += "".join(c if c.endswith("\n") else c + "\n" for c in comments) + "\n"
    text += card_body(card)
    return text.rstrip("\n") + "\n\n"


def _title_first(heading: str) -> str:
    """`! CAMERA\n\n## Title\n\n` as `## Title\n! CAMERA\n\n`; unchanged without a title."""
    lines = [line for line in heading.split("\n") if line]
    if len(lines) != 2:
        return heading
    return f"{lines[1]}\n{lines[0]}\n\n"


def flat_cards(scenes: List[dict]) -> List[dict]:
    flat: List[dict] = []
    for scene in scenes:
        flat.append({**scene, "card_type": "scene"})
        flat.extend(scene.get("shots") or [])
    return flat


def merge_cards_into_script(markdown: str, scenes: List[dict],
                            words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> str:
    """
    The stored script updated to match the cards: unchanged cards keep their
    text, changed cards are rewritten with their comments, new ones are added
    where they now sit and deleted ones are taken out.
    """
    preamble, blocks = split_script(markdown, words_per_minute)
    cards = flat_cards(scenes)
    old = [parsed_signature(b.card) for b in blocks]
    new = [stored_signature(c) for c in cards]

    matcher = difflib.SequenceMatcher(a=old, b=new, autojunk=False)
    opcodes = matcher.get_opcodes()
    # Blocks outside the matched runs: a card moved elsewhere takes its block along
    unmatched = [i for op, a1, a2, _, _ in opcodes if op != "equal" for i in range(a1, a2)]

    def moved_block(signature) -> Optional[ScriptBlock]:
        for i in unmatched:
            if old[i] == signature:
                unmatched.remove(i)
                return blocks[i]
        return None

    out = [preamble]
    for op, a1, a2, b1, b2 in opcodes:
        if op == "equal":
            out.extend(b.text for b in blocks[a1:a2])
            continue
        replaced = list(range(a1, a2))
        for card, signature in zip(cards[b1:b2], new[b1:b2]):
            moved = moved_block(signature)
            if moved is not None:
                out.append(_separated(out[-1]) + _ended(moved.text))
                continue
            previous = next((i for i in replaced if i in unmatched), None)
            if previous is not None:
                unmatched.remove(previous)
            out.append(_separated(out[-1]) + rewrite_block(card, blocks[previous] if previous is not None else None))
    return "".join(out)


def _ended(text: str) -> str:
    return text if text.endswith("\n") else text + "\n"


def _separated(before: str) -> str:
    """What to add so a rewritten block starts after a blank line."""
    if not before or before.endswith("\n\n"):
        return ""
    return "\n" if before.endswith("\n") else "\n\n"


def align_cards(old: List[tuple], new: List[tuple]) -> List[Optional[int]]:
    """
    For each new card signature, the index of the old card it continues, or
    None for a new card. Unchanged cards match where they stand, a moved card
    matches its old self anywhere, and a changed card takes the old card of the
    same kind it replaced. A card's type is the first item of its signature.
    """
    matcher = difflib.SequenceMatcher(a=old, b=new, autojunk=False)
    opcodes = matcher.get_opcodes()
    unmatched = [i for op, a1, a2, _, _ in opcodes if op != "equal" for i in range(a1, a2)]
    result: List[Optional[int]] = [None] * len(new)

    # Equal runs, then moves, before pairing changed cards, so a moved card is
    # never taken as the old self of some other changed card
    for op, a1, _, b1, b2 in opcodes:
        if op == "equal":
            for offset in range(b2 - b1):
                result[b1 + offset] = a1 + offset
    for op, _, _, b1, b2 in opcodes:
        if op == "equal":
            continue
        for j in range(b1, b2):
            moved = next((i for i in unmatched if old[i] == new[j]), None)
            if moved is not None:
                unmatched.remove(moved)
                result[j] = moved
    for op, a1, a2, b1, b2 in opcodes:
        if op == "equal":
            continue
        for j in range(b1, b2):
            if result[j] is not None:
                continue
            same_kind = next((i for i in range(a1, a2) if i in unmatched and old[i][0] == new[j][0]), None)
            if same_kind is not None:
                unmatched.remove(same_kind)
                result[j] = same_kind
    return result


TITLE_LINE = re.compile(r"^(//\s*Title\s*:)[^\n]*", re.I)


def with_script_title(markdown: Optional[str], title: str) -> Optional[str]:
    """The script with its first line's `// Title:` set to `title`, if it has one there."""
    if not markdown or not TITLE_LINE.match(markdown):
        return markdown
    return TITLE_LINE.sub(lambda m: f"{m.group(1)} {title}", markdown, count=1)
