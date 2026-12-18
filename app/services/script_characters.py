"""
Characters found in the script (issues #328 and #355).

The rules, the same in static/js/script_characters.js and tested against
tests/fixtures/script_characters.json:

- An `@NAME` cue at the start of a line names a speaker; the lines under it,
  up to a blank line, are what they say. An `@Name` inside a line is a mention.
- In the Film writing style, a name written in capitals in an action line is
  the screenplay way of bringing someone in (MARA, 30s, grabs a mug), so it is
  a character too. Headings, shots, transitions, comments and a short list of
  capitals that are not people (INT, CUT, USB, GPIO...) are skipped, and so are
  words of three letters or fewer that no cue uses.
- KEV, Kev, @KEV (V.O.) and @kev are one character: names are matched in
  capitals with any bracketed extension removed.
- A character is in a shot when the shot has their cue, their name in
  capitals, or their name as a whole word in any case.
"""
import math
import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set

# Capitals that are not people: screenplay terms, times of day, and the
# abbreviations a maker script is full of
NOT_PEOPLE = {
    "INT", "EXT", "I/E", "V.O", "O.S", "O.C", "CONT'D", "CONTD", "CUT", "CUT TO", "FADE", "FADE IN", "FADE OUT",
    "FADE TO", "DISSOLVE", "DISSOLVE TO", "SMASH", "MATCH", "SUPER", "TITLE", "CLOSE", "CLOSE ON", "CLOSE UP", "WIDE",
    "POV", "INSERT", "BACK", "BACK TO", "CONTINUOUS", "LATER", "MOMENTS LATER", "DAY", "NIGHT", "MORNING",
    "EVENING", "DAWN", "DUSK", "THE END", "END", "OK", "OKAY", "TV", "DIY", "LED", "LEDS", "USB", "GPIO", "PWM",
    "PLA", "PETG", "PCB", "CPU", "GPU", "API", "URL", "HDMI", "WIFI", "WI-FI", "UART", "ADC", "DAC", "SPI",
    "LCD", "OLED", "RGB", "AI", "CAD", "CNC", "NOTE", "TODO", "B-ROLL", "SCREEN", "TOP DOWN", "TALKING HEAD",
}

CUE = re.compile(r"^@([^(,\n]+)")
MENTION = re.compile(r"(?<![A-Za-z0-9.])@([A-Za-z][A-Za-z0-9_'-]*)")
CAPS_RUN = re.compile(r"(?<![A-Za-z0-9])([A-Z][A-Z'.-]*[A-Z](?:[ ][A-Z][A-Z'.-]*[A-Z])*)(?![A-Za-z0-9])")
WORD = re.compile(r"[A-Za-z][A-Za-z'-]*")


def character_key(name: str) -> str:
    """The form names are matched in: capitals, no bracketed extension, single spaces."""
    name = re.sub(r"\([^)]*\)", " ", name or "")
    name = re.sub(r"[^A-Za-z0-9' -]", " ", name)
    return " ".join(name.upper().split()).strip(" '-")


def display_name(key: str) -> str:
    """"SECURITY GUARD" -> "Security Guard", "O'BRIEN" -> "O'Brien"."""
    return re.sub(r"[A-Za-z]+", lambda m: m.group(0)[0].upper() + m.group(0)[1:].lower(), key.title())


@dataclass
class FoundCharacter:
    key: str
    name: str
    speaks: bool = False
    shots: Set[int] = field(default_factory=set)
    words: int = 0

    def seconds(self, words_per_minute: int) -> int:
        return math.ceil(self.words * 60 / words_per_minute) if self.words else 0


def speakers(markdown: Optional[str]) -> List[str]:
    """
    Who speaks in a shot: the names of its `@NAME` cues, once each, in the
    order they first speak ("@KEV (V.O.)" -> "Kev"). The Final Cut panel's
    shot list shows them as the shot's cast.
    """
    names: List[str] = []
    seen: Set[str] = set()
    for raw in (markdown or "").replace("\r\n", "\n").split("\n"):
        cue = CUE.match(raw.strip())
        key = character_key(cue.group(1)) if cue else ""
        if key and key not in seen:
            seen.add(key)
            names.append(display_name(key))
    return names


def _is_action(line: str) -> bool:
    return not (line.startswith(("@", "!", "#", "//", ">>", "(")) or line == "---")


def _mostly_capitals(line: str) -> bool:
    words = WORD.findall(line)
    return len(words) >= 4 and sum(1 for w in words if w.isupper()) / len(words) >= 0.7


def find_characters(markdown: str, action_capitals: bool = True,
                    known: Iterable[str] = ()) -> List[FoundCharacter]:
    """The characters a script names, in the order they first appear."""
    found: Dict[str, FoundCharacter] = {}
    known_keys = {character_key(k) for k in known if character_key(k)}
    lines = (markdown or "").replace("\r\n", "\n").split("\n")

    def note(key: str, shot: Optional[int]) -> Optional[FoundCharacter]:
        if not key:
            return None
        if key not in found:
            found[key] = FoundCharacter(key=key, name=display_name(key))
        if shot is not None:
            found[key].shots.add(shot)
        return found[key]

    # Cue keys first, so a three-letter name such as KEV counts in action lines too
    cue_keys = {character_key(m.group(1)) for line in lines for m in [CUE.match(line.strip())] if m}

    shot: Optional[int] = None
    speaker: Optional[FoundCharacter] = None
    for raw in lines:
        line = raw.strip()
        if not line:
            speaker = None
            continue
        if line.startswith("!") and len(line) > 1:
            shot = 0 if shot is None else shot + 1
            speaker = None
            continue
        if line.startswith(("###", "---", ">>")):
            speaker = None
            continue
        if line.startswith("//") or line.startswith("##"):
            continue
        cue = CUE.match(line)
        if cue:
            speaker = note(character_key(cue.group(1)), shot)
            if speaker:
                speaker.speaks = True
            continue
        if speaker is not None:
            if not re.fullmatch(r"\(.*\)", line):
                speaker.words += len(line.split())
            continue
        for mention in MENTION.finditer(line):
            note(character_key(mention.group(1)), shot)
        if not _is_action(line):
            continue
        if action_capitals and not _mostly_capitals(line):
            for run in CAPS_RUN.finditer(line):
                key = character_key(run.group(1))
                letters = len(re.sub(r"[^A-Z]", "", key))
                if not key or key in NOT_PEOPLE or any(word in NOT_PEOPLE for word in key.split()):
                    continue
                if letters <= 3 and key not in cue_keys and key not in known_keys:
                    continue
                note(key, shot)
        # A name already found counts in any case for which shots it is in: "Mara steps out"
        if shot is not None:
            upper = line.upper()
            for character in found.values():
                if shot not in character.shots and re.search(
                        r"(?<![A-Z0-9])" + re.escape(character.key) + r"(?![A-Z0-9])", upper):
                    character.shots.add(shot)
    return list(found.values())
