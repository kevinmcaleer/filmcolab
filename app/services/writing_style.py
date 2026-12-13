"""
Writing style: Film or YouTube words and menus in the script editor (issue #325).

The style changes what the editor offers and calls things (the slash menu,
"Characters" or "Presenters", the help), never how a script is stored. A
project can choose one; otherwise its owner's default is used; otherwise it
is told from the script: any scene heading that starts INT. or EXT. means
Film, and anything else (an empty script too) YouTube.
"""
import re
from typing import Iterable, Literal, Optional

WritingStyle = Literal["film", "youtube"]
WRITING_STYLES = ("film", "youtube")

# A screenplay scene heading: ### INT. KITCHEN - DAY, ### EXT. YARD, ### I/E. CAR
FILM_HEADING = re.compile(r"^\s*(?:###\s*)?(?:INT|EXT|I/E|INT\./EXT|EXT\./INT)[./ ]", re.IGNORECASE)


def style_from_headings(headings: Iterable[str]) -> WritingStyle:
    """Film when any scene heading reads like a screenplay's, else YouTube."""
    return "film" if any(FILM_HEADING.match(heading or "") for heading in headings) else "youtube"


def style_from_script(markdown: Optional[str]) -> WritingStyle:
    """The style a script is written in, from its `###` headings."""
    headings = [line for line in (markdown or "").split("\n") if line.strip().startswith("###")]
    return style_from_headings(headings)


def resolve_writing_style(storyboard) -> WritingStyle:
    """The style a project's editor uses (see the module docstring)."""
    if storyboard.writing_style in WRITING_STYLES:
        return storyboard.writing_style
    owner = storyboard.owner
    if owner is not None and owner.writing_style in WRITING_STYLES:
        return owner.writing_style
    if storyboard.script_markdown is not None:
        return style_from_script(storyboard.script_markdown)
    return style_from_headings(
        card.title for card in storyboard.cards if getattr(card.card_type, "value", card.card_type) == "scene"
    )
