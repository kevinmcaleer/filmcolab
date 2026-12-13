"""
Lists a solo creator needs, built from the script (issue #327).

Four lists sit beside the crew's shot list, call sheet, props and locations:

- B-roll to capture: `! B-ROLL` shots and `// B-roll:` cues, each with the
  line it covers.
- Screen recordings to make: `! SCREEN RECORDING` shots.
- Graphics and on-screen text: `// On screen:` and `// Slide:` cues (a slide
  is named "Slide: ..."), and shots whose camera direction names a graphic,
  title card or lower third.
- Parts and links: `// Part:` and `// Link:` lines and markdown links such as
  `[Raspberry Pi Pico](https://...)`, ready to paste into a video description.

Everything is read from the stored script each time, so the lists follow it.
"""
import csv
import io
import re
from dataclasses import asdict, dataclass
from html import escape
from typing import Dict, List, Optional

from app.services.script_parser import CUE_COMMENT, cue_kind, parse_editor_cards, without_comments
from app.services.shot_kinds import shot_kind

CREATOR_LISTS = {
    "broll": "B-roll to capture",
    "screen": "Screen recordings",
    "graphics": "Graphics and on-screen text",
    "links": "Parts and links",
}

GRAPHIC_TERMS = ("GRAPHIC", "TITLE CARD", "LOWER THIRD", "ON SCREEN TEXT", "ON-SCREEN TEXT", "TEXT ON SCREEN", "ANIMATION")
URL = re.compile(r"https?://[^\s)\]>]+")
MARKDOWN_LINK = re.compile(r"\[([^\]\n]+)\]\((https?://[^)\s]+)\)")
LINK_COMMENT = re.compile(r"^//\s*(link|part)\s*:\s*(.*)$", re.IGNORECASE)


@dataclass
class CreatorItem:
    """One row: what to capture, make or list, and where in the script it is."""
    name: str
    detail: str = ""  # the line it covers, or what the shot says
    section: str = ""
    shot: str = ""  # "2.1": section and shot number
    url: str = ""
    kind: str = ""  # link or part, for the parts and links list


def _first_spoken_line(text: str) -> str:
    for line in without_comments(text).split("\n"):
        line = line.strip()
        if line and not line.startswith("@") and not line.startswith("##") and not re.fullmatch(r"\(.*\)", line):
            return _plain(line)[:140]
    return ""


def _plain(text: str) -> str:
    """Text with markdown links shown as their words."""
    return MARKDOWN_LINK.sub(r"\1", text).strip()


def _name_and_url(text: str):
    """"Raspberry Pi Pico - https://..." -> ("Raspberry Pi Pico", "https://...")."""
    linked = MARKDOWN_LINK.search(text)
    if linked:
        return linked.group(1).strip(), linked.group(2)
    match = URL.search(text)
    url = match.group(0) if match else ""
    name = URL.sub("", text).strip(" -–—:|,\t") if url else text.strip()
    return (name or url), url


def creator_lists(markdown: str) -> Dict[str, List[CreatorItem]]:
    """Every creator list, in script order."""
    lists: Dict[str, List[CreatorItem]] = {key: [] for key in CREATOR_LISTS}
    shots = [card for card in parse_editor_cards(markdown or "") if card.type == "shot"]
    seen_links = set()

    section = ""
    section_number = 0
    shot_number = 0
    shot_index = -1
    last_spoken = ""

    def where() -> str:
        return f"{max(section_number, 1)}.{shot_number}" if shot_number else ""

    def add_link(kind: str, name: str, url: str):
        key = (name.lower(), url)
        if name and key not in seen_links:
            seen_links.add(key)
            lists["links"].append(CreatorItem(name=name, url=url, kind=kind, section=section, shot=where()))

    for raw in (markdown or "").replace("\r\n", "\n").split("\n"):
        line = raw.strip()
        if not line:
            continue
        if line.startswith("###"):
            section = re.sub(r"^###\s*", "", line).strip()
            section_number += 1
            shot_number = 0
            last_spoken = ""
            continue
        if line.startswith("!") and len(line) > 1:
            shot_index += 1
            shot_number += 1
            last_spoken = ""
            card = shots[shot_index] if shot_index < len(shots) else None
            direction = re.sub(r"^!\s*", "", line).strip()
            name = card.title if card else direction
            detail = _first_spoken_line(card.content) if card else ""
            kind = shot_kind(direction)
            if kind == "broll":
                lists["broll"].append(CreatorItem(name=name, detail=detail, section=section, shot=where()))
            elif kind == "screen_recording":
                lists["screen"].append(CreatorItem(name=name, detail=detail, section=section, shot=where()))
            elif any(term in direction.upper() for term in GRAPHIC_TERMS):
                lists["graphics"].append(CreatorItem(name=name, detail=detail, section=section, shot=where()))
            continue
        if line.startswith("//"):
            cue = CUE_COMMENT.match(line)
            if cue and cue.group(2).strip():
                kind = cue_kind(cue.group(1))
                target = "broll" if kind == "broll" else "graphics"
                name = cue.group(2).strip()
                if kind == "slide":
                    name = f"Slide: {name}"
                covers = last_spoken
                if not covers and 0 <= shot_index < len(shots):
                    covers = _first_spoken_line(shots[shot_index].content)
                lists[target].append(CreatorItem(name=name, detail=covers, section=section, shot=where()))
                continue
            link = LINK_COMMENT.match(line)
            if link and link.group(2).strip():
                name, url = _name_and_url(link.group(2))
                add_link(link.group(1).lower(), name, url)
            continue
        if line.startswith("##") or line == "---":
            continue
        for name, url in MARKDOWN_LINK.findall(line):
            add_link("link", name.strip(), url)
        if not line.startswith("@") and not re.fullmatch(r"\(.*\)", line):
            last_spoken = _plain(line)[:140]
    return lists


def description_text(items: List[CreatorItem]) -> str:
    """The parts and links as plain text for a YouTube description."""
    parts = [item for item in items if item.kind == "part"]
    links = [item for item in items if item.kind != "part"]
    blocks = []
    for heading, group in (("Parts", parts), ("Links", links)):
        if group:
            lines = [f"- {item.name}: {item.url}" if item.url and item.url != item.name else f"- {item.url or item.name}"
                     for item in group]
            blocks.append(heading + "\n" + "\n".join(lines))
    return "\n\n".join(blocks) + ("\n" if blocks else "")


EMPTY_HINTS = {
    "broll": "No B-roll yet. Start a shot with <code>! B-ROLL</code> or add a <code>// B-roll: what to show</code> line inside one.",
    "screen": "No screen recordings yet. Start a shot with <code>! SCREEN RECORDING</code>.",
    "graphics": "No graphics yet. Add a <code>// On screen: text</code> line inside a shot.",
    "links": "No parts or links yet. Add a <code>// Part: name</code> or <code>// Link: name - https://…</code> line, or a link such as <code>[Pico](https://…)</code>.",
}


def to_html(list_key: str, items: List[CreatorItem], storyboard_id: int) -> str:
    """The list as tick-box rows; ticks are kept in the browser (see storyboard_detail.js)."""
    title = CREATOR_LISTS[list_key]
    if not items:
        return f'<div class="creator-list"><p class="creator-list-empty">{EMPTY_HINTS[list_key]}</p></div>'
    rows = []
    for index, item in enumerate(items):
        tick_id = f"creator-{list_key}-{index}"
        key = escape(f"{item.name}|{item.url}|{item.shot}", quote=True)
        where = " · ".join(part for part in (f"Shot {item.shot}" if item.shot else "", item.section) if part)
        name = escape(item.name)
        if item.url and list_key == "links":
            label = f'{name} <a href="{escape(item.url, quote=True)}" target="_blank" rel="noopener">{escape(item.url)}</a>' \
                if item.url != item.name else f'<a href="{escape(item.url, quote=True)}" target="_blank" rel="noopener">{name}</a>'
        else:
            label = name
        detail = f'<span class="creator-list-detail">{escape(item.detail)}</span>' if item.detail else ""
        kind = '<span class="creator-list-kind">Part</span> ' if item.kind == "part" else ""
        rows.append(f"""
            <li class="creator-list-item">
                <input class="form-check-input creator-list-tick" type="checkbox" id="{tick_id}" data-tick-key="{key}">
                <div class="creator-list-body">
                    <label class="creator-list-name" for="{tick_id}">{kind}{label}</label>
                    {detail}
                    {f'<span class="creator-list-where">{escape(where)}</span>' if where else ''}
                </div>
            </li>""")
    copy = ('<button type="button" class="btn btn-light creator-list-copy" onclick="copyPartsAndLinks()">'
            '<i class="bi bi-clipboard" aria-hidden="true"></i> Copy for the description</button>') if list_key == "links" else ""
    return f"""
        <div class="creator-list" data-list="{list_key}" data-storyboard-id="{storyboard_id}">
            <div class="creator-list-head">
                <h3 class="creator-list-title">{escape(title)}</h3>
                <span class="creator-list-count">{len(items)}</span>
                {copy}
            </div>
            <ul class="creator-list-items">{''.join(rows)}
            </ul>
        </div>"""


def to_csv(list_key: str, items: List[CreatorItem]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    if list_key == "links":
        writer.writerow(["Kind", "Name", "URL", "Shot", "Section"])
        for item in items:
            writer.writerow([item.kind.capitalize(), item.name, item.url, item.shot, item.section])
    else:
        writer.writerow(["Done", "What", "Covers", "Shot", "Section"])
        for item in items:
            writer.writerow(["", item.name, item.detail, item.shot, item.section])
    return out.getvalue()


def to_dict(list_key: str, items: List[CreatorItem]) -> dict:
    return {"list": list_key, "title": CREATOR_LISTS[list_key], "items": [asdict(item) for item in items]}
