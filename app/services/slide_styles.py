"""
Slide styles (epic #451, issue #447): the transition and builds a deck gets
when it is downloaded for Keynote, set once instead of on every slide.

A style is a dict:
    transition:      {"effect", "duration", "direction"} or None
    title_build, subtitle_build, body_build, image_build:
                     {"effect", "duration", "start", "delay", "direction"} or None,
                     body_build also "delivery" ("all at once" or "by bullet")

A style is named by a ref: "builtin:<key>" for one FilmColab ships, or
"style:<id>" for one a person made. A deck with no style uses its project
owner's default, and a person with no default uses the first built-in.

Settings written in a slide's own comments win: a slide with a transition
comment keeps its transition, and a slide with any build comment keeps its
builds and gets none from the style.
"""
from typing import Dict, Optional

from sqlalchemy.orm import Session

from app.models import SlideStyle, User

TRANSITION_EFFECTS = ("dissolve", "wipe", "push", "magic move")
BUILD_EFFECTS = ("dissolve", "wipe", "move in", "fade and move")
# Effects that go a way: the others take no direction
TRANSITION_DIRECTIONAL = ("wipe", "push")
BUILD_DIRECTIONAL = ("wipe", "move in", "fade and move")
DIRECTIONS = ("from left", "from right", "from top", "from bottom")
STARTS = ("on click", "after previous", "with previous")
DELIVERIES = ("all at once", "by bullet")
BUILD_TARGETS = ("title_build", "subtitle_build", "body_build", "image_build")

# Kev's look for his fortnightly videos: wipe between slides, the title wipes in
# from the left, the subtitle after it, then the body fades in bullet by bullet.
WIPE_AND_FADE = {
    "transition": {"effect": "wipe", "duration": 0.75, "direction": None},
    "title_build": {"effect": "wipe", "duration": 1.0, "start": "on click", "delay": 0.0, "direction": "from left"},
    "subtitle_build": {"effect": "wipe", "duration": 1.0, "start": "after previous", "delay": 0.1,
                       "direction": "from left"},
    "body_build": {"effect": "fade and move", "duration": 0.3, "start": "on click", "delay": 0.0,
                   "direction": None, "delivery": "by bullet"},
    "image_build": {"effect": "dissolve", "duration": 1.0, "start": "after previous", "delay": 0.0,
                    "direction": None},
}
PLAIN = {"transition": None, "title_build": None, "subtitle_build": None, "body_build": None, "image_build": None}

BUILTIN_STYLES = {
    "wipe-and-fade": ("Wipe and fade", WIPE_AND_FADE),
    "plain": ("No builds", PLAIN),
}
FIRST_BUILTIN = "builtin:wipe-and-fade"


def builtin_ref(key: str) -> str:
    return f"builtin:{key}"


def style_ref(style: SlideStyle) -> str:
    return f"style:{style.id}"


def own_style(db: Session, user_id: int, ref: Optional[str]) -> Optional[SlideStyle]:
    """The person's own style a ref names, or None."""
    if not ref or not ref.startswith("style:") or not ref[6:].isdigit():
        return None
    return db.query(SlideStyle).filter(SlideStyle.id == int(ref[6:]), SlideStyle.user_id == user_id).first()


def find_style(db: Session, ref: Optional[str]) -> Optional[dict]:
    """{"ref", "name", "builtin", "settings"} for a ref, or None when it names nothing."""
    if ref and ref.startswith("builtin:") and ref[8:] in BUILTIN_STYLES:
        name, settings = BUILTIN_STYLES[ref[8:]]
        return {"ref": ref, "name": name, "builtin": True, "settings": settings}
    if ref and ref.startswith("style:") and ref[6:].isdigit():
        style = db.get(SlideStyle, int(ref[6:]))
        if style:
            return {"ref": ref, "name": style.name, "builtin": False, "settings": style.settings}
    return None


def default_ref(user: Optional[User]) -> str:
    return (user.default_slide_style if user else None) or FIRST_BUILTIN


def deck_style(db: Session, deck_ref: Optional[str], owner: Optional[User]) -> dict:
    """The style a deck is downloaded in: its own, else its owner's default, else the first built-in."""
    for ref in (deck_ref, default_ref(owner), FIRST_BUILTIN):
        style = find_style(db, ref)
        if style:
            return style
    raise AssertionError("the first built-in style is always found")  # pragma: no cover


def usable_by(db: Session, ref: str, user: User, owner_id: int) -> bool:
    """A ref a person may give a project: a built-in, their own style or the project owner's."""
    if ref.startswith("builtin:"):
        return ref[8:] in BUILTIN_STYLES
    return bool(own_style(db, user.id, ref) or own_style(db, owner_id, ref))


def styles_for(db: Session, user: User) -> list:
    """The built-ins, then the person's own styles by name."""
    found = [{"ref": builtin_ref(key), "name": name, "builtin": True, "settings": settings}
             for key, (name, settings) in BUILTIN_STYLES.items()]
    own = db.query(SlideStyle).filter(SlideStyle.user_id == user.id).order_by(SlideStyle.name, SlideStyle.id)
    found += [{"ref": style_ref(s), "name": s.name, "builtin": False, "settings": s.settings} for s in own]
    return found


# ---- Putting a style on a pykeynote deck ----

def _build_args(build: dict, with_delivery: bool = False) -> Dict:
    args = {"effect": build["effect"], "duration": build.get("duration") or 1.0,
            "start": build.get("start") or "on click", "delay": build.get("delay") or 0.0}
    if build.get("direction") and build["effect"] in BUILD_DIRECTIONAL:
        args["direction"] = build["direction"]
    if with_delivery:
        args["delivery"] = build.get("delivery") or "all at once"
    return args


def _transition_args(transition: dict) -> Dict:
    args = {"effect": transition["effect"], "duration": transition.get("duration") or 1.0}
    if transition.get("direction") and transition["effect"] in TRANSITION_DIRECTIONAL:
        args["direction"] = transition["direction"]
    return args


def apply_slide_style(deck, specs: list, settings: dict) -> None:
    """
    Put the style on a deck made by pykeynote's from_markdown, slide by slide.
    `specs` are pykeynote's parse_markdown of the same text, so a slide's own
    transition and builds can be left as they are.
    """
    transition = settings.get("transition")
    builds = {target: settings.get(target) for target in BUILD_TARGETS}
    for index, spec in enumerate(specs):
        if index >= len(deck):
            break
        if transition and not spec.transition:
            deck[index].set_transition(**_transition_args(transition))
        if spec.builds:
            continue
        if any(builds[t] for t in ("title_build", "subtitle_build", "body_build")):
            deck.apply_style(
                title_build=_build_args(builds["title_build"]) if builds["title_build"] else None,
                subtitle_build=_build_args(builds["subtitle_build"]) if builds["subtitle_build"] else None,
                body_build=_build_args(builds["body_build"], True) if builds["body_build"] else None,
                slides=[index],
            )
        if builds["image_build"]:
            slide = deck[index]
            for image in slide.images:
                slide.add_build(image.identifier, **_build_args(builds["image_build"]))
