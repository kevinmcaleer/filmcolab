"""
What a script needs, scene by scene and all together (issue #363).

Two lists, read from the stored script each time like the creator lists:

- By scene: one block for each scene (a section, in the YouTube style) with
  who speaks in it, its parts and its props, like a breakdown sheet.
- Everything to bring: each part and prop once, with how many and the shots
  that need it.

People are the `@NAME` cues. Things are the lines that list them inside a
shot: `// Part:`, `// Prop:` (issue #360) and, since words can be tagged by
hand (#361), `// Tool:`, `// Software:`, `// Wardrobe:`, `// Vehicle:`,
`// Animal:` and `// Set:`. They are typed, tagged or added from the Breakdown
list (#359). A project's own categories (#362) are lines too, the category's
name before the colon: `// Camera gear: overhead rig`.
Order is script order: scenes as written, shots numbered within their scene.
"""
import csv
import io
import re
from dataclasses import asdict, dataclass, field
from html import escape
from typing import Dict, List

from app.services.creator_lists import _name_and_url
from app.services.script_props import parse_prop

BREAKDOWN_LISTS = {
    "byscene": "What each scene needs",
    "bring": "Everything to bring",
}
# The same lists in the YouTube writing style's words
YOUTUBE_TITLES = {"byscene": "What each section needs"}

CATEGORIES = (
    ("people", "People"), ("parts", "Parts"), ("tools", "Tools"), ("software", "Software and files"),
    ("props", "Props"), ("wardrobe", "Wardrobe"), ("vehicles", "Vehicles"), ("animals", "Animals"), ("set", "Set"),
)
# One of a category, for the Kind column of a spreadsheet
SINGULAR = {"parts": "Part", "tools": "Tool", "software": "Software", "props": "Prop", "wardrobe": "Wardrobe",
            "vehicles": "Vehicle", "animals": "Animal", "set": "Set"}

# A line that lists a thing, and the category its first word means (the same words as static/js/script_tags.js)
THING_LINE = re.compile(r"^//\s*(parts?|props?|tools?|software|wardrobe|vehicles?|animals?|set)\s*:\s*(.*)$", re.IGNORECASE)
LINE_CATEGORY = {"part": "parts", "prop": "props", "tool": "tools", "software": "software", "wardrobe": "wardrobe",
                 "vehicle": "vehicles", "animal": "animals", "set": "set"}


def line_category(word: str) -> str:
    word = word.lower()
    return LINE_CATEGORY.get(word) or LINE_CATEGORY[word.rstrip("s")]


# A line that might be one of the project's own categories: "// Camera gear: overhead rig"
OWN_LINE = re.compile(r"^//\s*([^:/]{1,40}?)\s*:\s*(.*)$")
OWN_PREFIX = "own:"


def own_key(name: str) -> str:
    return " ".join(str(name or "").lower().split())


def own_names(choices) -> List[str]:
    """The names of a project's own categories, from its stored breakdown choices."""
    names = []
    for category in (choices or {}).get("own") or []:
        name = " ".join(str((category or {}).get("name") or "").split())
        if name and own_key(name) not in [own_key(n) for n in names]:
            names.append(name)
    return names


def category_label(key: str) -> str:
    return key[len(OWN_PREFIX):] if key.startswith(OWN_PREFIX) else dict(CATEGORIES)[key]


def kind_label(key: str) -> str:
    return key[len(OWN_PREFIX):] if key.startswith(OWN_PREFIX) else SINGULAR[key]


@dataclass
class Needed:
    """One thing a scene or the whole script needs."""
    name: str
    quantity: int = 1
    shots: List[str] = field(default_factory=list)  # "2.1": scene and shot number
    scenes: List[str] = field(default_factory=list)  # scene headings, for the all-items list


@dataclass
class SceneNeeds:
    number: int
    title: str
    shots: int = 0
    people: List[Needed] = field(default_factory=list)
    parts: List[Needed] = field(default_factory=list)
    tools: List[Needed] = field(default_factory=list)
    software: List[Needed] = field(default_factory=list)
    props: List[Needed] = field(default_factory=list)
    wardrobe: List[Needed] = field(default_factory=list)
    vehicles: List[Needed] = field(default_factory=list)
    animals: List[Needed] = field(default_factory=list)
    set: List[Needed] = field(default_factory=list)
    # The project's own categories, by name, in the order the project lists them
    own: Dict[str, List[Needed]] = field(default_factory=dict)

    def rows(self):
        """(key, label, items) for every category, the project's own last."""
        return [(key, label, getattr(self, key)) for key, label in CATEGORIES] + [
            (OWN_PREFIX + name, name, items) for name, items in self.own.items()]

    def is_empty(self) -> bool:
        return not any(items for _, _, items in self.rows())


def _add(items: List[Needed], name: str, shot: str, quantity: int = 1, scene: str = ""):
    """Add a thing, or the shot to a thing already there; names match without case."""
    name = " ".join(name.split())
    if not name:
        return
    same = next((item for item in items if item.name.lower() == name.lower()), None)
    if same is None:
        same = Needed(name=name, quantity=quantity)
        items.append(same)
    same.quantity = max(same.quantity, quantity)
    if shot and shot not in same.shots:
        same.shots.append(shot)
    if scene and scene not in same.scenes:
        same.scenes.append(scene)


def scene_needs(markdown: str, own: List[str] = ()) -> List[SceneNeeds]:
    """Every scene of the script with what it needs, in script order. `own` names the project's own categories."""
    scenes: List[SceneNeeds] = []
    shot_number = 0
    own_by_key = {own_key(name): name for name in own}

    def new_scene(number: int, title: str) -> SceneNeeds:
        return SceneNeeds(number=number, title=title, own={name: [] for name in own_by_key.values()})

    def current() -> SceneNeeds:
        # Words above the first heading belong to an unnamed first scene
        if not scenes:
            scenes.append(new_scene(1, ""))
        return scenes[-1]

    def where() -> str:
        return f"{current().number}.{shot_number}" if shot_number else ""

    for raw in (markdown or "").replace("\r\n", "\n").split("\n"):
        line = raw.strip()
        if not line:
            continue
        if line.startswith("###"):
            scenes.append(new_scene(len(scenes) + 1, re.sub(r"^###\s*", "", line).strip()))
            shot_number = 0
            continue
        if line.startswith("!") and len(line) > 1:
            shot_number += 1
            current().shots = shot_number
            continue
        if line.startswith("@") and len(line) > 1:
            _add(current().people, line[1:].strip(), where())
            continue
        thing = THING_LINE.match(line)
        if not thing:
            mine = OWN_LINE.match(line)
            name = own_by_key.get(own_key(mine.group(1))) if mine else None
            for piece in (mine.group(2).split(",") if name else []):
                if piece.strip():
                    parsed = parse_prop(piece)
                    _add(current().own[name], parsed.name, where(), parsed.quantity)
            continue
        if not thing.group(2).strip():
            continue
        category = line_category(thing.group(1))
        if category == "parts":
            _add(current().parts, _name_and_url(thing.group(2))[0], where())
            continue
        for piece in thing.group(2).split(","):
            if piece.strip():
                parsed = parse_prop(piece)
                _add(getattr(current(), category), parsed.name, where(), parsed.quantity)
    return scenes


def all_needs(markdown: str, own: List[str] = ()) -> Dict[str, List[Needed]]:
    """Each person, part and prop once, with every shot and scene that needs it.
    A category of the project's own has the key "own:" and its name."""
    together: Dict[str, List[Needed]] = {key: [] for key, _ in CATEGORIES}
    for scene in scene_needs(markdown, own):
        for key, _, items in scene.rows():
            for item in items:
                for shot in item.shots or [""]:
                    _add(together.setdefault(key, []), item.name, shot, item.quantity, scene.title or f"Scene {scene.number}")
    return together


def list_title(list_key: str, style: str) -> str:
    return (YOUTUBE_TITLES if style == "youtube" else {}).get(list_key, BREAKDOWN_LISTS[list_key])


def _named(item: Needed) -> str:
    return f"{item.name} ({item.quantity})" if item.quantity > 1 else item.name


def _people_word(style: str) -> str:
    return "Presenters" if style == "youtube" else "Characters"


EMPTY_HINT = ("Nothing to list yet. Add things from <strong>Breakdown</strong>, or type a "
              "<code>// Prop: name</code> or <code>// Part: name</code> line inside a shot, "
              "or select words in the script and choose <strong>Tag as</strong>.")


def _wrap(list_key: str, title: str, count: str, body: str) -> str:
    return f"""
        <div class="creator-list needs-list" data-list="{list_key}">
            <div class="creator-list-head">
                <h3 class="creator-list-title">{escape(title)}</h3>
                <span class="creator-list-count">{escape(count)}</span>
            </div>{body}
        </div>"""


def by_scene_html(scenes: List[SceneNeeds], style: str) -> str:
    title = list_title("byscene", style)
    if all(scene.is_empty() for scene in scenes):
        return _wrap("byscene", title, "", f'<p class="creator-list-empty">{EMPTY_HINT}</p>')
    blocks = []
    for scene in scenes:
        rows = []
        for key, label, items in scene.rows():
            if items:
                label = _people_word(style) if key == "people" else escape(label)
                rows.append(f'<div class="needs-row"><dt>{label}</dt><dd>{escape(", ".join(_named(i) for i in items))}</dd></div>')
        shots = f"{scene.shots} shot{'' if scene.shots == 1 else 's'}"
        body = f'<dl class="needs-rows">{"".join(rows)}</dl>' if rows else '<p class="creator-list-where">Nothing listed</p>'
        blocks.append(f"""
            <section class="needs-scene">
                <h4 class="needs-scene-title"><span class="needs-number">{scene.number}</span> {escape(scene.title or "Before the first heading")}
                    <span class="creator-list-count">{shots}</span></h4>
                {body}
            </section>""")
    word = "section" if style == "youtube" else "scene"
    return _wrap("byscene", title, f"{len(scenes)} {word}{'' if len(scenes) == 1 else 's'}", "".join(blocks))


def bring_html(needs: Dict[str, List[Needed]], style: str) -> str:
    title = list_title("bring", style)
    things = [(key, category_label(key)) for key in needs if key != "people" and needs[key]]
    if not things:
        return _wrap("bring", title, "", f'<p class="creator-list-empty">{EMPTY_HINT}</p>')
    blocks = []
    for key, label in things:
        rows = []
        for index, item in enumerate(needs[key]):
            tick_id = f"needs-{re.sub(r'[^a-z0-9]+', '-', key.lower())}-{index}"
            where = f"Shot{'' if len(item.shots) == 1 else 's'} {', '.join(item.shots)}" if item.shots else ""
            rows.append(f"""
                <li class="creator-list-item">
                    <input class="form-check-input creator-list-tick" type="checkbox" id="{tick_id}" data-tick-key="{escape(f'{key}|{item.name.lower()}', quote=True)}">
                    <div class="creator-list-body">
                        <label class="creator-list-name" for="{tick_id}">{escape(_named(item))}</label>
                        {f'<span class="creator-list-where">{escape(where)}</span>' if where else ''}
                    </div>
                </li>""")
        blocks.append(f"""
            <section class="needs-scene">
                <h4 class="needs-scene-title">{escape(label)} <span class="creator-list-count">{len(needs[key])}</span></h4>
                <ul class="creator-list-items">{''.join(rows)}
                </ul>
            </section>""")
    total = sum(len(needs[key]) for key, _ in things)
    return _wrap("bring", title, str(total), "".join(blocks))


def by_scene_csv(scenes: List[SceneNeeds], style: str) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    columns = scenes[0].rows() if scenes else [(key, label, []) for key, label in CATEGORIES]
    writer.writerow(["Number", "Section" if style == "youtube" else "Scene", "Shots", _people_word(style)]
                    + [label for key, label, _ in columns if key != "people"])
    for scene in scenes:
        writer.writerow([scene.number, scene.title, scene.shots] + [
            ", ".join(_named(item) for item in items) for _, _, items in scene.rows()])
    return out.getvalue()


def bring_csv(needs: Dict[str, List[Needed]], style: str) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Got it", "Kind", "Name", "How many", "Shots", "Sections" if style == "youtube" else "Scenes"])
    for key in needs:
        if key == "people":
            continue
        for item in needs[key]:
            writer.writerow(["", kind_label(key), item.name, item.quantity, ", ".join(item.shots), "; ".join(item.scenes)])
    return out.getvalue()


def by_scene_dict(scenes: List[SceneNeeds], style: str) -> dict:
    return {"list": "byscene", "title": list_title("byscene", style), "scenes": [asdict(scene) for scene in scenes]}


def bring_dict(needs: Dict[str, List[Needed]], style: str) -> dict:
    return {"list": "bring", "title": list_title("bring", style),
            "labels": {key: category_label(key) for key in needs if key != "people"},
            "items": {key: [asdict(item) for item in needs[key]] for key in needs if key != "people"}}
