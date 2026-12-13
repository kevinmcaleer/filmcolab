"""
Start the slides from the script (epic #451, issue #446), with no AI.

A first deck is a title slide from the project, then one slide per section
heading (`### Hook`) with bullets from the section's on-screen cues
(`// On screen: Part list`) and its list lines (`- A Pico`).

Each made slide carries `<!-- section: <key> <hash> -->`: the section it came
from and a short hash of that section's text when it was made. pykeynote
ignores the comment. Making slides again only adds slides for sections the
deck doesn't have yet, so nothing is duplicated and no edit is lost. A slide
whose section's hash has changed is "script changed": the Slides page shows
the difference and lets the creator choose.
"""
import hashlib
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from app.services.script_parser import CUE_COMMENT, cue_kind

SECTION_COMMENT = re.compile(r"^<!--\s*section:\s*(\S+)(?:\s+([0-9a-f]+))?\s*-->$")
LIST_LINE = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(.*\S)\s*$")
TITLE_KEY = "title"


@dataclass
class ScriptSection:
    key: str
    title: str
    hash: str
    bullets: List[str] = field(default_factory=list)
    subtitle: Optional[str] = None

    @property
    def markdown(self) -> str:
        """The slide made from this section."""
        lines = [f"<!-- section: {self.key} {self.hash} -->", f"# {self.title}"]
        if self.subtitle:
            lines.append(f"## {self.subtitle}")
        if self.bullets:
            lines.append("")
            lines += [f"- {bullet}" for bullet in self.bullets]
        return "\n".join(lines)

    def to_dict(self) -> dict:
        return {"key": self.key, "title": self.title, "hash": self.hash, "markdown": self.markdown}


def short_hash(text: str) -> str:
    normal = "\n".join(line.rstrip() for line in text.strip().splitlines())
    return hashlib.sha1(normal.encode("utf-8")).hexdigest()[:8]


def section_key(title: str, taken: set) -> str:
    """A key for a section from its heading: lower-hyphen, unique in the script."""
    base = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:32] or "section"
    key, n = base, 2
    while key in taken or key == TITLE_KEY:
        key = f"{base}-{n}"
        n += 1
    taken.add(key)
    return key


def title_section(title: str, description: Optional[str]) -> ScriptSection:
    first_line = (description or "").strip().split("\n")[0].strip()[:120] or None
    return ScriptSection(TITLE_KEY, title.strip() or "Untitled", short_hash(f"{title}\n{first_line or ''}"),
                         subtitle=first_line)


def script_sections(script: str, title: str, description: Optional[str] = None) -> List[ScriptSection]:
    """The title slide, then a slide for each ### section of the script, in order."""
    sections = [title_section(title, description)]
    taken: set = set()
    current: Optional[Tuple[str, List[str]]] = None

    def close():
        if current is None:
            return
        heading, lines = current
        section = ScriptSection(section_key(heading, taken), heading, short_hash("\n".join([heading, *lines])))
        for line in lines:
            cue = CUE_COMMENT.match(line.strip())
            if cue and cue_kind(cue.group(1)) == "on_screen" and cue.group(2).strip():
                section.bullets.append(cue.group(2).strip())
                continue
            item = LIST_LINE.match(line)
            if item and not line.strip().startswith("//"):
                section.bullets.append(item.group(1))
        sections.append(section)

    for line in (script or "").replace("\r\n", "\n").split("\n"):
        stripped = line.strip()
        if stripped.startswith("###"):
            close()
            current = (re.sub(r"^#+\s*", "", stripped).strip() or "Section", [])
        elif current is not None:
            current[1].append(line)
    close()
    return sections


# ---- The deck as blocks, kept exactly as typed ----

def split_blocks(markdown: str) -> Tuple[List[List[str]], List[str]]:
    """The deck's lines in blocks between --- lines (not in code), and the separator lines themselves."""
    blocks: List[List[str]] = [[]]
    separators: List[str] = []
    in_fence = False
    for line in (markdown or "").split("\n"):
        if line.strip().startswith("```"):
            in_fence = not in_fence
        if not in_fence and line.strip() == "---":
            separators.append(line)
            blocks.append([])
        else:
            blocks[-1].append(line)
    return blocks, separators


def join_blocks(blocks: List[List[str]], separators: List[str]) -> str:
    out: List[str] = []
    for index, block in enumerate(blocks):
        if index:
            out.append(separators[index - 1])
        out.extend(block)
    return "\n".join(out)


def block_section(block: List[str]) -> Optional[str]:
    for line in block:
        match = SECTION_COMMENT.match(line.strip())
        if match:
            return match.group(1)
    return None


def merge_sections(deck: str, sections: List[ScriptSection]) -> Tuple[str, int]:
    """
    The deck with a slide added for each section it doesn't have, after the
    slide of the section before it, and how many were added. Slides already in
    the deck are left exactly as they are.
    """
    blocks, separators = split_blocks(deck)
    have = {block_section(block) for block in blocks}
    missing = [s for s in sections if s.key not in have]
    if not missing:
        return deck, 0
    if not any(line.strip() for block in blocks for line in block):
        text = "\n\n---\n\n".join(section.markdown for section in sections) + "\n"
        return text, len(sections)
    order = [s.key for s in sections]
    for section in missing:
        before = order[:order.index(section.key)]
        at = 0
        for index, block in enumerate(blocks):
            if block_section(block) in before:
                at = index + 1
        if at == 0 and section.key != TITLE_KEY and blocks and any(l.strip() for l in blocks[0]):
            at = len(blocks)  # no section before it in the deck: it goes at the end
        new = ["", *section.markdown.split("\n"), ""]
        if at < len(blocks) or at == 0:
            blocks.insert(at, new)
            separators.insert(min(at, len(separators)), "---")
        else:
            blocks.append(new)
            separators.append("---")
    return join_blocks(blocks, separators), len(missing)


def section_hashes(sections: List[ScriptSection]) -> Dict[str, str]:
    return {s.key: s.hash for s in sections}
