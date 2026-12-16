"""
Parser for md2script markdown, the script format the editor uses.

    // Title: My Film            front matter: `// Key: value` lines at the top
    ### INT. KITCHEN - DAY       scene heading
    ## Kettle boils              shot title (storyboard only, not printed)
    ! CLOSE ON                   shot / camera direction
    @KEV                         character cue, followed by
    (quietly)                    parentheticals and
    Hello there.                 dialogue until a blank line
    >> CUT TO:                   transition
    // B-roll: ...               comment (ignored in the script)
    Anything else                action

parse_script gives a flat list of elements that the PDF renderer lays out, and
that other tools (such as the MCP server) can read. parse_editor_scenes gives
the scene and shot cards the markdown editor makes from the same text.
"""
import math
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from app.services.script_notes import without_notes

SCENE_HEADING = "scene_heading"
SHOT_TITLE = "shot_title"
SHOT = "shot"
CHARACTER = "character"
PARENTHETICAL = "parenthetical"
DIALOGUE = "dialogue"
TRANSITION = "transition"
ACTION = "action"

FRONT_MATTER = re.compile(r"^//\s*([A-Za-z][\w ]*?)\s*:\s*(.*)$")


@dataclass
class ScriptElement:
    kind: str
    text: str


@dataclass
class ParsedScript:
    metadata: Dict[str, str] = field(default_factory=dict)
    resources: List[str] = field(default_factory=list)
    elements: List[ScriptElement] = field(default_factory=list)

    @property
    def title(self) -> str:
        return self.metadata.get("title", "")

    def scenes(self) -> List[str]:
        return [e.text for e in self.elements if e.kind == SCENE_HEADING]

    def characters(self) -> List[str]:
        """Character names in order of first appearance."""
        names: List[str] = []
        for element in self.elements:
            if element.kind == CHARACTER:
                name = character_name(element.text)
                if name not in names:
                    names.append(name)
        return names


def character_name(cue: str) -> str:
    """KEV (V.O.) -> KEV"""
    return re.sub(r"\s*\(.*\)\s*$", "", cue).strip()


def parse_front_matter(lines: List[str], script: ParsedScript) -> int:
    """Read the `// Key: value` block at the top; returns the first line after it."""
    index = 0
    in_resources = False
    while index < len(lines):
        line = lines[index].strip()
        if not line:
            index += 1
            continue
        if not line.startswith("//"):
            break
        body = line[2:].strip()
        if in_resources and body.startswith("@"):
            script.resources.append(body)
        else:
            match = FRONT_MATTER.match(line)
            if not match:
                break
            key, value = match.group(1).strip().lower(), match.group(2).strip()
            in_resources = key == "resources"
            if not in_resources:
                script.metadata[key] = value
        index += 1
    return index


def parse_script(markdown: str) -> ParsedScript:
    """Parse md2script markdown into front matter and screenplay elements."""
    script = ParsedScript()
    lines = (markdown or "").replace("\r\n", "\n").split("\n")
    index = parse_front_matter(lines, script)

    action: List[str] = []
    in_dialogue = False

    def flush_action():
        if action:
            script.elements.append(ScriptElement(ACTION, " ".join(action)))
            action.clear()

    for raw in lines[index:]:
        line = raw.strip()
        if not line:
            flush_action()
            in_dialogue = False
            continue
        if line.startswith("//"):
            continue
        if line.startswith("###"):
            flush_action()
            in_dialogue = False
            script.elements.append(ScriptElement(SCENE_HEADING, line[3:].strip().upper()))
        elif line.startswith("##"):
            flush_action()
            in_dialogue = False
            script.elements.append(ScriptElement(SHOT_TITLE, line[2:].strip()))
        elif line.startswith(">>"):
            flush_action()
            in_dialogue = False
            script.elements.append(ScriptElement(TRANSITION, line[2:].strip().upper()))
        elif line.startswith("!"):
            flush_action()
            in_dialogue = False
            script.elements.append(ScriptElement(SHOT, line[1:].strip().upper() or "SHOT"))
        elif line.startswith("@") and len(line) > 1:
            flush_action()
            in_dialogue = True
            script.elements.append(ScriptElement(CHARACTER, line[1:].strip().upper()))
        elif in_dialogue and line.startswith("(") and line.endswith(")"):
            script.elements.append(ScriptElement(PARENTHETICAL, line))
        elif in_dialogue:
            previous = script.elements[-1]
            if previous.kind == DIALOGUE:
                previous.text = f"{previous.text} {line}"
            else:
                script.elements.append(ScriptElement(DIALOGUE, line))
        else:
            action.append(line)
    flush_action()
    return script


# ---- Editor cards ----
#
# The markdown editor turns the same text into scene and shot cards; this is a
# port of parseMarkdownToScenes / cardsToMarkdown in storyboard_detail.js, so
# that a script written through the API (the MCP server's set_script) makes the
# same cards the editor would.

DURATION_COMMENT = re.compile(r"Duration:\s*(\d+)", re.I)
# A production note on a shot: kept in the shot's text so it survives a round trip (issue #209)
NOTE_COMMENT = re.compile(r"^//\s*note\s*:\s*(.*)$", re.I)


def shot_notes(text: str) -> List[str]:
    """The `// Note:` lines in a shot's text, without the prefix."""
    notes = []
    for line in (text or "").split("\n"):
        match = NOTE_COMMENT.match(line.strip())
        if match and match.group(1).strip():
            notes.append(match.group(1).strip())
    return notes


# One-line cues inside a shot (issue #325): `// B-roll: soldering close-up`
# and `// On screen: Part list`, and `// Slide: What you need`, the slide that
# is up from that line (issue #449). They are comments, so the spoken script
# stays as it is.
CUE_COMMENT = re.compile(r"^//\s*(b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:\s*(.*)$", re.IGNORECASE)
CUE_LABELS = {"broll": "B-roll", "on_screen": "On screen", "slide": "Slide"}


def cue_kind(word: str) -> str:
    """"broll", "on_screen" or "slide" for the word before a cue's colon."""
    word = word.lower()
    if word.startswith("b"):
        return "broll"
    return "slide" if word == "slide" else "on_screen"
# `// Prop: crowbar` and `// Props: torch, map x2`: what a shot needs on set (issue #360)
PROP_COMMENT = re.compile(r"^//\s*props?\s*:\s*(.*)$", re.IGNORECASE)


def shot_cues(text: str) -> List[Tuple[str, str]]:
    """The B-roll, on-screen text and slide cues in a shot's text, as (kind, text) pairs."""
    cues = []
    for line in (text or "").split("\n"):
        match = CUE_COMMENT.match(line.strip())
        if match and match.group(2).strip():
            cues.append((cue_kind(match.group(1)), match.group(2).strip()))
    return cues


def without_comments(text: str) -> str:
    """The text without `//` lines, for timing and previews."""
    return "\n".join(line for line in (text or "").split("\n") if not line.strip().startswith("//"))


@dataclass
class EditorCard:
    type: str  # "scene" or "shot"
    title: str
    camera_direction: Optional[str] = None
    content: str = ""
    duration: Optional[int] = None


@dataclass
class EditorScene:
    title: str
    content: str = ""
    shots: List[EditorCard] = field(default_factory=list)


DEFAULT_WORDS_PER_MINUTE = 150


def calculate_duration(text: str, words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> int:
    """Seconds to speak the text at the reading speed, plus a second either side (3–300)."""
    words = len(without_comments(text).split())
    if not words:
        return 3
    per_second = (words_per_minute or DEFAULT_WORDS_PER_MINUTE) / 60
    return max(3, min(math.ceil(round(words / per_second, 6)) + 2, 300))


DEFAULT_SHOT_MARKER = "! SHOT"


def insert_missing_shot_markers(markdown: str) -> Tuple[str, int]:
    """
    Add `! SHOT` wherever text would otherwise belong to no shot, as the editor
    does when saving or pasting (insertMissingShotMarkers in storyboard_detail.js):
    after each `###` heading followed directly by content (looking past blank
    lines and comments), and before text no shot is open for, such as text
    above the first heading (issue #323). Returns the fixed markdown and how
    many markers were added.
    """
    lines = (markdown or "").split("\n")
    out: List[str] = []
    added = 0
    in_shot = False
    for i, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("###"):
            out.append(line)
            in_shot = False
            following = i + 1
            while following < len(lines) and (not lines[following].strip() or lines[following].strip().startswith("//")):
                following += 1
            if following < len(lines):
                nxt = lines[following].strip()
                if not (nxt.startswith("!") or nxt.startswith("##") or nxt == "---"):
                    # Keep one blank line either side of the marker
                    followed_by_blank = i + 1 < len(lines) and not lines[i + 1].strip()
                    out.extend(["", DEFAULT_SHOT_MARKER] + ([] if followed_by_blank else [""]))
                    added += 1
                    in_shot = True
            continue
        if stripped.startswith("!") and len(stripped) > 1:
            in_shot = True
        elif stripped == "---":
            in_shot = False
        elif stripped and not stripped.startswith("//") and not stripped.startswith("##") and not in_shot:
            out.extend([DEFAULT_SHOT_MARKER, ""])
            added += 1
            in_shot = True
        out.append(line)
    return "\n".join(out), added


def _is_shot_marker(stripped: str) -> bool:
    return stripped.startswith("!") and len(stripped) > 1


def is_leading_shot_title(lines: List[str], index: int) -> bool:
    """
    True for a `## Title` written above its shot: the next line with text is a
    `!` marker and the line with text before it is not (issue #324). A title
    straight after a marker stays that shot's, as cards_to_markdown writes it.
    """
    stripped = lines[index].strip()
    if not stripped.startswith("##") or stripped.startswith("###"):
        return False
    before = index - 1
    while before >= 0 and not lines[before].strip():
        before -= 1
    if before >= 0 and _is_shot_marker(lines[before].strip()):
        return False
    after = index + 1
    while after < len(lines) and not lines[after].strip():
        after += 1
    return after < len(lines) and _is_shot_marker(lines[after].strip())


def parse_editor_cards(markdown: str, words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> List[EditorCard]:
    """
    Scene and shot cards in script order. As in the editor, text that is not
    under a shot marker (`!`) is not part of any card; run
    insert_missing_shot_markers first to give all text a shot.
    """
    cards: List[EditorCard] = []
    current: Optional[EditorCard] = None
    content: List[str] = []
    duration: Optional[int] = None
    leading_title: Optional[str] = None

    def save_current():
        nonlocal duration
        if current is not None:
            current.content = "\n".join(content).strip()
            current.duration = duration if duration is not None else calculate_duration(current.content, words_per_minute)
            if current.title:
                cards.append(current)
        content.clear()
        duration = None

    # The notes block is the writer's, not the last shot's (issue 27)
    lines = without_notes((markdown or "").replace("\r\n", "\n").split("\n"))
    for index, line in enumerate(lines):
        stripped = line.strip()
        if current is None and not stripped:
            continue
        if stripped.startswith("//"):
            match = DURATION_COMMENT.search(stripped)
            if match:
                duration = int(match.group(1))
            elif (NOTE_COMMENT.match(stripped) or CUE_COMMENT.match(stripped) or PROP_COMMENT.match(stripped)) and current is not None and current.type == "shot":
                content.append(line)
            continue
        if stripped == "---":
            save_current()
            current = None
            continue
        if stripped.startswith("###"):
            save_current()
            current = EditorCard("scene", re.sub(r"^###\s*", "", stripped).strip())
            continue
        if stripped.startswith("!") and len(stripped) > 1:
            save_current()
            camera = re.sub(r"^!\s*", "", stripped).strip()
            current = EditorCard("shot", leading_title or camera or "Shot", camera)
            leading_title = None
            continue
        if is_leading_shot_title(lines, index):
            leading_title = re.sub(r"^##\s*", "", stripped).strip() or None
            continue
        if stripped.startswith("##"):
            title = re.sub(r"^##\s*", "", stripped).strip()
            if current is not None and current.type == "shot" and title:
                current.title = title
            continue
        if current is not None and current.type == "scene" and stripped:
            # Text after a scene heading closes the scene
            save_current()
            current = None
        content.append(line)

    save_current()
    return cards


def parse_editor_scenes(markdown: str, words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> List[EditorScene]:
    """Shots grouped under their scene; shots before any scene get an 'Untitled Scene'."""
    scenes: List[EditorScene] = []
    for card in parse_editor_cards(markdown, words_per_minute):
        if card.type == "scene":
            scenes.append(EditorScene(card.title, card.content))
        else:
            if not scenes:
                scenes.append(EditorScene("Untitled Scene"))
            scenes[-1].shots.append(card)
    return scenes


def cards_to_markdown(title: str, description: str, scenes: List[dict], characters: List[dict] = ()) -> str:
    """
    The editor's markdown for a storyboard: front matter, then each scene and
    its shots. `scenes` are hierarchy dicts (as GET .../cards/hierarchy returns).
    """
    out = f"// Title: {title or 'Untitled project'}\n"
    if description:
        out += f"// Description: {description}\n"
    if characters:
        out += "// Resources:\n"
        seen = set()
        for character in characters:
            name = (character.get("name") or "").upper()
            if not name or name in seen:
                continue
            seen.add(name)
            line = f"@{name}"
            desc = character.get("description") or ""
            notes = f'"{character["character_notes"]}"' if character.get("character_notes") else ""
            if desc or notes:
                line += ", " + desc
            if notes:
                line += ", " + notes
            out += f"// {line}\n"
    out += "\n"

    cards = []
    for scene in scenes:
        cards.append(scene)
        cards.extend(scene.get("shots") or [])

    last_was_scene = False
    for index, card in enumerate(cards):
        is_shot = card.get("card_type") != "scene"
        if index > 0 and not is_shot and last_was_scene:
            out += "\n---\n\n"
        elif index > 0:
            out += "\n"
        out += card_markdown(card)
        last_was_scene = last_was_scene or not is_shot
    return out


def card_heading(card: dict) -> str:
    """The `###` line of a scene, or the `!` line (and `##` title) of a shot."""
    if card.get("card_type") == "scene":
        return f"### {(card.get('title') or '').upper()}\n\n"
    camera = card.get("camera_direction") or "SHOT"
    heading = f"! {camera.upper()}\n\n"
    if card.get("title") and card["title"].upper() != camera.upper():
        heading += f"## {card['title']}\n\n"
    return heading


def card_body(card: dict) -> str:
    """A card's text and its `// Duration:` line."""
    out = ""
    if card.get("markdown_content"):
        out += card["markdown_content"] + "\n"
    if card.get("duration"):
        out += f"\n// Duration: {card['duration']}s\n"
    return out


def card_markdown(card: dict) -> str:
    """One card as the editor writes it (a hierarchy or flat card dict)."""
    return card_heading(card) + card_body(card)
