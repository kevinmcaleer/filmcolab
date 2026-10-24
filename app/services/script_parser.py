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

The result is a flat list of elements that the PDF renderer lays out, and that
other tools (such as the MCP server) can read.
"""
import re
from dataclasses import dataclass, field
from typing import Dict, List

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
