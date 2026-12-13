"""
Reading Obsidian notes (issue #461): front matter, and what a vault note
means in FilmColab. Shared by the import and the download (#462), which
writes the same shapes back out.

Only the front matter shapes a vault uses are read: `key: value`, a list
under a key (`  - item`), and an empty value. Values may be quoted.
"""
import re
from datetime import date
from typing import Dict, List, Optional, Tuple

FRONT_MATTER = re.compile(r"\A---\r?\n(.*?)\r?\n---\r?\n?", re.S)
WIKI_LINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]")
NAV_EMBED = re.compile(r"^!\[\[(?:Nav|Navigation)\b[^\]]*\]\]\s*\n?", re.M | re.I)


def _scalar(text: str):
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        return text[1:-1]
    if text.lower() in ("true", "false"):
        return text.lower() == "true"
    if re.fullmatch(r"-?\d+", text):
        return int(text)
    return text


def split_front_matter(text: str) -> Tuple[Dict[str, object], str]:
    """(front matter as a dict, the body after it). A note without any gives ({}, text)."""
    text = (text or "").lstrip("﻿")
    match = FRONT_MATTER.match(text)
    if not match:
        return {}, text
    values: Dict[str, object] = {}
    key = None
    for line in match.group(1).splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        item = re.match(r"^\s*-\s*(.*)$", line)
        if item and key is not None:
            if not isinstance(values.get(key), list):
                values[key] = []
            if item.group(1).strip():
                values[key].append(_scalar(item.group(1)))
            continue
        pair = re.match(r"^([^:\s][^:]*):\s*(.*)$", line)
        if pair:
            key = pair.group(1).strip()
            raw = pair.group(2).strip()
            if raw.startswith("[") and raw.endswith("]") and not raw.startswith("[["):
                values[key] = [_scalar(part) for part in raw[1:-1].split(",") if part.strip()]
            else:
                values[key] = _scalar(raw) if raw else None
    return values, text[match.end():]


def field(front: Dict[str, object], name: str):
    """A front matter value whatever the case of its key (`Status` or `status`)."""
    for key, value in front.items():
        if key.lower() == name.lower():
            return value
    return None


def as_list(value) -> List[str]:
    if value is None or value == "":
        return []
    items = value if isinstance(value, list) else [value]
    return [unlink(str(item)).strip() for item in items if str(item).strip()]


def first(value):
    """The first item of a list, or the value itself."""
    if isinstance(value, list):
        return value[0] if value else None
    return value


def unlink(text: str) -> str:
    """`[[Snakie]]` -> `Snakie`, `[[Grove|the Grove kit]]` -> `the Grove kit`."""
    return WIKI_LINK.sub(lambda m: (m.group(2) or m.group(1)).strip(), text or "")


def note_date(value) -> Optional[date]:
    value = first(value)
    if isinstance(value, date):
        return value
    match = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(value or ""))
    if not match:
        return None
    try:
        return date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    except ValueError:
        return None


def strip_nav(body: str) -> str:
    """The body without the `![[Nav - X]]` embed and the rule after it that production notes start with."""
    body = NAV_EMBED.sub("", body, count=1)
    return re.sub(r"\A\s*---\s*\n", "", body).lstrip("\n")


# ---- ideas ----

STATUS_WORDS = {
    "draft": "draft", "idea": "draft", "new": "draft",
    "open": "open", "todo": "open", "to do": "open", "paused": "open", "sleeping": "open",
    "in progress": "in_progress", "inprogress": "in_progress", "in_progress": "in_progress", "doing": "in_progress",
    "done": "done", "developed": "done", "complete": "done", "completed": "done", "published": "done",
    "dropped": "dropped", "duplicate": "dropped", "abandoned": "dropped", "cancelled": "dropped",
}
PRIORITY_WORDS = {"high": "high", "urgent": "high", "medium": "medium", "normal": "medium", "low": "low"}


def idea_status(value) -> Tuple[str, Optional[str]]:
    """(status, a note when the word was not understood). Emoji and case don't matter."""
    word = first(value)
    if word in (None, ""):
        return "draft", None
    plain = re.sub(r"[^\w\s]", "", str(word)).strip().lower()
    if plain in STATUS_WORDS:
        return STATUS_WORDS[plain], None
    return "draft", f'status "{word}" read as Draft'


def idea_priority(value) -> Tuple[Optional[str], Optional[str]]:
    word = first(value)
    if word in (None, ""):
        return None, None
    plain = str(word).strip().lower()
    if plain in PRIORITY_WORDS:
        return PRIORITY_WORDS[plain], None
    return None, f'priority "{word}" left out'


def idea_from_note(name: str, text: str) -> dict:
    """The fields of an idea from a vault idea note, with notes on anything not understood."""
    front, body = split_front_matter(text)
    title = re.sub(r"\.md$", "", name.rsplit("/", 1)[-1]).replace("_", " ").strip()
    warnings = []
    status, note = idea_status(field(front, "status"))
    if note:
        warnings.append(note)
    priority, note = idea_priority(field(front, "priority"))
    if note:
        warnings.append(note)
    rating = _int(first(field(front, "rating")), 1, 5)
    if field(front, "rating") not in (None, "") and rating is None:
        warnings.append(f'rating "{field(front, "rating")}" left out')
    tags = [tag.lower() for tag in as_list(field(front, "tags"))]
    starred = field(front, "starred") is True or "starred" in tags
    body = body.strip("\n")
    heading = re.match(r"^#\s+(.+)\n+", body)
    if heading and heading.group(1).strip().lower() == title.lower():
        body = body[heading.end():]
    return {
        "title": title[:200] or "Untitled idea",
        "body": body.strip() + ("\n" if body.strip() else ""),
        "status": status, "rating": rating, "priority": priority,
        "rank": _int(first(field(front, "rank")), None, None), "starred": starred,
        "topics": [topic for topic in as_list(field(front, "topics")) if topic.lower() != "trello"],
        "pillar": _text(field(front, "pillar"), 60), "audience": _text(field(front, "audience"), 200),
        "difficulty": _text(field(front, "difficulty"), 30), "series": _text(field(front, "series"), 100),
        "idea_date": note_date(field(front, "date")),
        "is_idea": "idea" in tags or bool(front),
        "warnings": warnings,
    }


def _int(value, low, high) -> Optional[int]:
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    if (low is not None and number < low) or (high is not None and number > high):
        return None
    return number


def _text(value, length: int) -> Optional[str]:
    items = as_list(value)
    text = ", ".join(items).strip()
    return text[:length] or None


# ---- production folders ----

NUMBERED = re.compile(r"^(\d{1,2}[a-z]?)\s*(?:-\s*)?(.*)$", re.I)

# Words in a note's name, checked in this order, and the kind they mean
NAME_KINDS = [
    ("creative direction", "creative_direction"),
    ("script review", "script_review"),
    ("script notes", "script_notes"),
    ("fact check", "fact_check"),
    ("impact score", "impact_score"),
    ("talking points", "talking_points"),
    ("youtube description", "description"),
    ("description", "description"),
    ("blog post", "blog_post"),
    ("social posts", "social_posts"),
    ("newsletter", "newsletter"),
    ("build log", "build_log"),
    ("shot list", "shot_list"),
    ("shots list", "shot_list"),
    ("run sheet", "shot_list"),
    ("run of show", "shot_list"),
    ("graphics", "graphics"),
    ("slides", "graphics"),
    ("thumbnail", "thumbnail"),
    ("research", "research"),
    ("outline", "outline"),
    ("brief", "brief"),
    ("hook", "hook"),
    ("dashboard", "dashboard"),
    ("script", "script"),
]

# Kinds by the vault's number, for a numbered note whose name says nothing
NUMBER_KINDS = {
    "00": "creative_direction", "01": "script", "02": "shot_list", "03": "graphics", "04": "research",
    "05": "build_log", "06": "talking_points", "07": "brief", "08": "outline", "09": "hook", "10": "thumbnail",
    "11": "script_review", "12": "fact_check", "13": "impact_score", "14": "description", "15": "blog_post",
    "16": "social_posts", "17": "newsletter",
}


def note_kind(name: str) -> Tuple[str, str]:
    """
    (kind, title) for a note in a production folder, from its name: "07 Brief
    - Grover.md" is the brief. Nav notes are "skip"; unnumbered notes are notes.
    """
    stem = re.sub(r"\.md$", "", name.rsplit("/", 1)[-1], flags=re.I).strip()
    if re.match(r"^(nav\b|.*\bnavigation$)", stem, re.I) or re.match(r"^\d+\s*-?\s*.*navigation$", stem, re.I):
        return "skip", stem
    numbered = NUMBERED.match(stem)
    if not numbered:
        return "note", stem
    number, rest = numbered.group(1), numbered.group(2).strip(" -")
    lowered = rest.lower()
    for words, kind in NAME_KINDS:
        if lowered.startswith(words) or f" {words}" in f" {lowered}":
            return kind, rest
    if rest:
        return "note", rest
    return NUMBER_KINDS.get(number.zfill(2)[:2], "note"), stem


# ---- creative direction ----

def _sections(body: str) -> Dict[str, str]:
    """`## Heading` -> the text under it (sub-headings included), keyed in lower case."""
    sections, current, lines = {}, None, []
    for line in body.splitlines():
        heading = re.match(r"^##\s+(.+?)\s*$", line)
        if heading:
            if current:
                sections[current] = "\n".join(lines).strip()
            current, lines = heading.group(1).strip().lower(), []
        elif current:
            lines.append(line)
    if current:
        sections[current] = "\n".join(lines).strip()
    return sections


def _section(sections: Dict[str, str], *starts: str) -> str:
    for key, text in sections.items():
        if any(key.startswith(start) for start in starts):
            return text
    return ""


def _plain(text: str) -> str:
    text = unlink(text)
    text = re.sub(r"\*\*|__|`", "", text)
    return text.strip()


def _quoted(text: str) -> str:
    """The first quoted title in a line, or the line up to a dash or a full stop."""
    text = _plain(text)
    quoted = re.search(r"[\"“]([^\"”]+)[\"”]", text)
    if quoted:
        return quoted.group(1).strip()
    return re.split(r"\s+[—–-]\s+|\.\s", text)[0].strip()


def _bullet(text: str, *labels: str) -> Optional[str]:
    """The value after `- **Label:**` in a section."""
    for line in text.splitlines():
        plain = _plain(re.sub(r"^\s*[-*]\s*", "", line))
        for label in labels:
            match = re.match(rf"^{label}[^:]*:\s*(.+)$", plain, re.I)
            if match:
                return match.group(1).strip()
    return None


def _table_rows(text: str) -> List[List[str]]:
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("|") or re.match(r"^\|[\s:|-]+\|$", line):
            continue
        rows.append([cell.strip() for cell in line.strip("|").split("|")])
    return rows


def direction_from_note(text: str) -> dict:
    """
    The creative direction fields and decision log rows a `00 Creative
    Direction` note holds. What can't be placed stays in the note, which is
    also kept as a document.
    """
    _, body = split_front_matter(text)
    sections = _sections(strip_nav(body))
    locked = _section(sections, "locked title", "title")
    fields = {}
    working = _bullet(locked, "working title")
    if working:
        fields["working_title"] = _quoted(working)[:200]
    partner = _bullet(locked, "approved a/b", "a/b")
    if partner:
        fields["ab_title"] = _quoted(partner)[:200]
    shortlist = [_quoted(re.sub(r"^\s*\d+\.\s*", "", line)) for line in locked.splitlines()
                 if re.match(r"^\s*\d+\.\s+", line)]
    if shortlist:
        fields["title_shortlist"] = [title[:200] for title in shortlist if title]
    pillar_text = _section(sections, "pillar")
    pillar = _bullet(pillar_text, "pillar")
    if pillar:
        fields["pillar"] = re.split(r"\s+[—–-]\s+|[,.(]", pillar)[0].strip()[:60]
    audience = _bullet(pillar_text, "audience", "primary audience")
    if audience:
        fields["audience"] = _plain(audience)[:200]
    for name, starts in (("tone", ("tone",)), ("mention_limits", ("mention",)), ("notes", ("open items",))):
        value = _section(sections, *starts)
        if value:
            fields[name] = value
    chosen = _section(sections, "chosen")
    hook = _bullet(chosen, "hook")
    if hook:
        fields["hook"] = _plain(hook)
    thumbnail = _bullet(chosen, "thumbnail")
    if thumbnail:
        fields["thumbnail"] = _plain(thumbnail)
    decisions = []
    rows = _table_rows(_section(sections, "decision log"))
    if rows:
        header = [cell.lower() for cell in rows[0]]
        column = lambda *names: next((i for i, cell in enumerate(header) if any(n in cell for n in names)), None)
        decided, why, who, when = column("decision", "what"), column("why", "reason", "rationale", "impact"), \
            column("by", "who", "owner"), column("date", "when")
        for row in rows[1:]:
            pick = lambda i: _plain(row[i]) if i is not None and i < len(row) else ""
            text = pick(decided) or " · ".join(_plain(cell) for cell in row if cell)
            if text:
                decisions.append({"decision": text[:2000], "why": pick(why)[:4000] or None,
                                  "decided_by": pick(who)[:120] or None, "date": note_date(pick(when))})
    return {"fields": fields, "decisions": decisions}


# ---- pictures ----

PICTURE_EMBED = re.compile(r"!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp))(?:\|[^\]]*)?\]\]", re.I)
PICTURE_LINK = re.compile(r"!\[([^\]]*)\]\((?!https?:|fc-picture:)([^)\s]+\.(?:png|jpe?g|gif|webp))\)", re.I)


def pictures_in(markdown: str) -> List[str]:
    """Names of the pictures a note shows from its own folder."""
    names = [m.group(1) for m in PICTURE_EMBED.finditer(markdown or "")]
    names += [m.group(2) for m in PICTURE_LINK.finditer(markdown or "")]
    return names


def relink_pictures(markdown: str, keys: Dict[str, str]) -> str:
    """Point a note's pictures at their uploaded copies (fc-picture:<key>); unknown ones stay as written."""
    def key_for(name: str) -> Optional[str]:
        base = name.rsplit("/", 1)[-1].lower()
        return keys.get(base)

    def embed(match):
        key = key_for(match.group(1))
        return f"![{match.group(1).rsplit('/', 1)[-1]}](fc-picture:{key})" if key else match.group(0)

    def link(match):
        key = key_for(match.group(2))
        return f"![{match.group(1)}](fc-picture:{key})" if key else match.group(0)

    return PICTURE_LINK.sub(link, PICTURE_EMBED.sub(embed, markdown or ""))
