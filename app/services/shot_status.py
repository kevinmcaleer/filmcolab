"""
What a shot's status means (issues #199 and #385).

- ``planned``: not filmed yet
- ``filmed``: there's footage
- ``pickup``: filmed, but it needs a pickup shot, so there's still filming to do
- ``edited``: in the edit
- ``cut``: left out of the edit, so nothing more is needed for it

Progress counts treat filmed, edited and cut shots as needing no more
filming, so a project with a cut shot can still reach "all shots filmed".
"""
from typing import Literal

ShotStatus = Literal["planned", "filmed", "pickup", "edited", "cut"]
SHOT_STATUSES = ("planned", "filmed", "pickup", "edited", "cut")
NOTHING_TO_FILM = ("filmed", "edited", "cut")


def nothing_to_film(status) -> bool:
    """True when the shot needs no more filming."""
    return status in NOTHING_TO_FILM
