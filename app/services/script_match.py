"""
The script against what was said in a cut (issue #441).

The script's spoken lines are lined up with the cut's transcript (#440) by
plain text matching, word by word, with no AI. Each line comes out as said,
changed (said differently), dropped, or moved (said, but somewhere else in
the cut). Runs of words said that are in no line are lines added on the day.
Scenes said out of their script order are moved.

From the match come two suggestions, and nothing changes without a yes:

* chapters: where each scene starts in the cut, from its first line said;
* changes: "Update the script to match the video" as a list of line edits,
  applied together as one new script version (#300).
"""
import difflib
import hashlib
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence

from app.services.script_parser import is_leading_shot_title

# A line is said when this share of its words and what was said for it match
SAID_RATIO = 0.9
# A dropped line found elsewhere in the cut is moved when this share of its words are there
MOVED_SHARE = 0.6
# Shorter runs of unscripted words are kept with the line next to them
ADDED_MIN_WORDS = 4
# Lines this short are too common to find again elsewhere
MOVED_MIN_WORDS = 4

Word = Dict


def normalise(text: str) -> str:
    """A word as matched: lower case, letters and digits only (as cut_transcript.js does)."""
    return re.sub(r"[^\w']+|_", "", str(text or "").lower()).replace("'", "")


def script_hash(markdown: Optional[str]) -> str:
    """Which version of the script a match was made against."""
    return hashlib.sha256((markdown or "").encode("utf-8")).hexdigest()[:16]


def _is_spoken(lines: List[str], index: int) -> bool:
    stripped = lines[index].strip()
    if not stripped or stripped.startswith(("#", "!", "//", "<!--", "---", "@")):
        return False
    if is_leading_shot_title(lines, index):
        return False
    letters = re.sub(r"[^A-Za-z]", "", stripped)
    if letters and letters.isupper() and len(stripped.split()) <= 4:
        return False  # a character cue or a transition, such as KEV or CUT TO:
    if stripped.startswith("(") and stripped.endswith(")"):
        return False  # a parenthetical
    return True


_LIST_MARK = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+)")


@dataclass
class ScriptLine:
    index: int       # line number in the script, from 0
    scene: int       # scene number, from 0, as the script's cards are numbered
    text: str        # the words, without any list mark
    prefix: str = ""  # a list mark or indent to keep when the line is rewritten
    words: List[str] = field(default_factory=list)


def spoken_lines(markdown: str) -> List[ScriptLine]:
    """The lines of the script that are said, each with its scene."""
    lines = (markdown or "").splitlines()
    found: List[ScriptLine] = []
    scene = -1
    for index, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("###"):
            scene += 1
            continue
        if stripped.startswith("!") and len(stripped) > 1 and scene < 0:
            scene = 0  # shots before any scene are in an untitled one, as the parser makes it
        if not _is_spoken(lines, index):
            continue
        scene = max(scene, 0)
        mark = _LIST_MARK.match(line)
        prefix = mark.group(1) if mark else line[:len(line) - len(line.lstrip())]
        text = line[len(prefix):].strip()
        words = [w for w in (normalise(part) for part in text.split()) if w]
        if words:
            found.append(ScriptLine(index, scene, text, prefix, words))
    return found


@dataclass
class LineMatch:
    line: ScriptLine
    status: str = "dropped"           # said, changed, dropped or moved
    matched: int = 0                  # words matched exactly
    said: List[int] = field(default_factory=list)  # transcript word indexes said for this line

    @property
    def start(self) -> Optional[int]:
        return min(self.said) if self.said else None


@dataclass
class AddedRun:
    after_line: int                   # script line index it follows, -1 before the first
    words: List[int]                  # transcript word indexes
    moved_line: Optional[int] = None  # a dropped line it turned out to be


@dataclass
class Match:
    lines: List[LineMatch]
    added: List[AddedRun]


def match_words(lines: List[ScriptLine], said: Sequence[Word]) -> Match:
    """
    Line the script's spoken words up with the transcript's. Runs of two or
    more words the same in both, in order, are anchors (one word alone is too
    common to trust, unless it is a whole line). A line said is the stretch of
    the transcript between its first and last anchored word.
    """
    script_words: List[str] = []
    owner: List[int] = []
    for number, line in enumerate(lines):
        script_words.extend(line.words)
        owner.extend([number] * len(line.words))
    heard = [normalise(word.get("word", "")) for word in said]
    keep = [i for i, word in enumerate(heard) if word]
    said_words = [heard[i] for i in keep]

    results = [LineMatch(line) for line in lines]
    anchored = set()
    matcher = difflib.SequenceMatcher(None, script_words, said_words, autojunk=False)
    for block in matcher.get_matching_blocks():
        if block.size == 0:
            continue
        if block.size == 1 and len(lines[owner[block.a]].words) > 1:
            continue
        for offset in range(block.size):
            result = results[owner[block.a + offset]]
            result.matched += 1
            result.said.append(keep[block.b + offset])
            anchored.add(keep[block.b + offset])

    # A line said is everything from its first anchored word to its last
    for result in results:
        if result.said:
            result.said = list(range(min(result.said), max(result.said) + 1))
    covered = {i for result in results for i in result.said}

    # Words said in no line finish the sentence of the line next to them;
    # what is left is a line added on the day, or a few words more for a line
    added: List[AddedRun] = []
    for run in _runs([i for i in keep if i not in covered]):
        before = max((r for r in results if r.said and max(r.said) < run[0]),
                     key=lambda r: max(r.said), default=None)
        after = min((r for r in results if r.said and min(r.said) > run[-1]),
                    key=lambda r: min(r.said), default=None)
        touching_before = before if before and max(before.said) == run[0] - 1 else None
        touching_after = after if after and min(after.said) == run[-1] + 1 else None
        first, last = 0, len(run)
        if touching_before and not _ends_sentence(said[run[0] - 1]):
            ends = [k for k in range(len(run)) if _ends_sentence(said[run[k]])]
            if ends:
                first = ends[0] + 1
            elif not touching_after:
                first = len(run)
            touching_before.said.extend(run[:first])
        if touching_after and first < last and not _ends_sentence(said[run[-1]]):
            ends = [k for k in range(first, len(run)) if _ends_sentence(said[run[k]])]
            last = ends[-1] + 1 if ends else first
            touching_after.said = run[last:] + touching_after.said
        rest = run[first:last]
        if not rest:
            continue
        if len(rest) < ADDED_MIN_WORDS and (before or after):
            (before or after).said = sorted((before or after).said + rest)
        else:
            added.append(AddedRun(before.line.index if before else -1, rest))
    for result in results:
        result.said.sort()

    for result in results:
        count = len(result.said)
        ratio = 2 * result.matched / (len(result.line.words) + count) if count else 0
        result.status = "said" if ratio >= SAID_RATIO else ("changed" if count else "dropped")

    _find_moved(results, added, said)
    return Match(results, added)


def _ends_sentence(word: Word) -> bool:
    return str(word.get("word", "")).strip().rstrip("\"')\u201d").endswith((".", "?", "!"))


def _runs(indexes: List[int]) -> List[List[int]]:
    """Consecutive transcript indexes, grouped."""
    runs: List[List[int]] = []
    for index in indexes:
        if runs and index == runs[-1][-1] + 1:
            runs[-1].append(index)
        else:
            runs.append([index])
    return runs


def _find_moved(results: List[LineMatch], added: List[AddedRun], said: Sequence[Word]) -> None:
    """
    A dropped line that turns up in a run said elsewhere was moved, not
    dropped. It takes its stretch of the run; what is left either side stays
    added when it is long enough to be a line.
    """
    for result in results:
        if result.status != "dropped" or len(result.line.words) < MOVED_MIN_WORDS:
            continue
        for position, run in enumerate(added):
            if run.moved_line is not None:
                continue
            run_words = [normalise(said[i].get("word", "")) for i in run.words]
            matcher = difflib.SequenceMatcher(None, result.line.words, run_words, autojunk=False)
            blocks = [block for block in matcher.get_matching_blocks() if block.size]
            found = sum(block.size for block in blocks)
            if found < MOVED_SHARE * len(result.line.words):
                continue
            first, last = blocks[0].b, blocks[-1].b + blocks[-1].size - 1
            result.status = "moved"
            result.matched = found
            result.said = run.words[first:last + 1]
            pieces = []
            for part in (run.words[:first], run.words[last + 1:]):
                if len(part) >= ADDED_MIN_WORDS:
                    pieces.append(AddedRun(run.after_line, part))
                elif part:
                    result.said = sorted(result.said + part)
            added[position:position + 1] = [AddedRun(run.after_line, result.said, result.line.index)] + pieces
            break


def said_text(said: Sequence[Word], indexes: Sequence[int]) -> str:
    """The words said, as text."""
    if not indexes:
        return ""
    return " ".join(str(said[i].get("word", "")).strip() for i in range(min(indexes), max(indexes) + 1)).strip()


# ---- The report ----

def scene_starts(match: Match, said: Sequence[Word]) -> Dict[int, float]:
    """Each scene's first second said in the cut, by scene number."""
    starts: Dict[int, float] = {}
    for result in match.lines:
        if result.status in ("said", "changed", "moved") and result.said:
            seconds = float(said[result.start].get("start", 0))
            scene = result.line.scene
            starts[scene] = min(starts.get(scene, seconds), seconds)
    return starts


def moved_scenes(starts: Dict[int, float]) -> List[int]:
    """Scenes said before a scene that comes earlier in the script."""
    moved = []
    latest = None
    for scene in sorted(starts):
        if latest is not None and starts[scene] < latest:
            moved.append(scene)
        else:
            latest = starts[scene]
    return moved


def proposed_changes(match: Match, said: Sequence[Word]) -> List[Dict]:
    """The script edits that make it say what the cut says, each with an id to choose it by."""
    changes = []
    for result in match.lines:
        line = result.line
        if result.status == "changed":
            after = said_text(said, result.said)
            if after and normalise(after) != normalise(line.text):
                changes.append({"id": f"change-{line.index}", "kind": "change", "line": line.index,
                                "before": line.text, "after": after})
        elif result.status == "dropped":
            changes.append({"id": f"drop-{line.index}", "kind": "drop", "line": line.index,
                            "before": line.text, "after": ""})
    for number, run in enumerate(match.added):
        if run.moved_line is None:
            changes.append({"id": f"add-{run.after_line}-{number}", "kind": "add", "line": run.after_line,
                            "before": "", "after": said_text(said, run.words),
                            "seconds": float(said[run.words[0]].get("start", 0))})
    return changes


def apply_changes(markdown: str, lines: List[ScriptLine], changes: List[Dict]) -> str:
    """The script with the chosen changes made."""
    text_lines = (markdown or "").splitlines()
    ending = "\n" if (markdown or "").endswith("\n") else ""
    by_index = {line.index: line for line in lines}
    first_spoken = lines[0].index if lines else len(text_lines)
    replace: Dict[int, Optional[str]] = {}
    inserts: Dict[int, List[str]] = {}
    for change in changes:
        if change["kind"] == "change":
            line = by_index[change["line"]]
            replace[line.index] = f"{line.prefix}{change['after']}"
        elif change["kind"] == "drop":
            replace[change["line"]] = None
        elif change["kind"] == "add":
            # After the line it follows, or before the first spoken line
            at = change["line"] if change["line"] >= 0 else first_spoken - 1
            inserts.setdefault(at, []).append(change["after"])

    out: List[str] = []
    for at in inserts.get(-1, []):
        out.extend([at, ""])
    for index, line in enumerate(text_lines):
        if index in replace:
            if replace[index] is not None:
                out.append(replace[index])
            elif out and not out[-1].strip() and index + 1 < len(text_lines) and not text_lines[index + 1].strip():
                out.pop()  # no double gap where a paragraph was
        else:
            out.append(line)
        for added in inserts.get(index, []):
            out.extend(["", added])
    return "\n".join(out) + ending


def seconds_to_frame(cut, seconds: float) -> int:
    if cut.fps_num and cut.fps_den:
        return int(round(seconds * cut.fps_num / cut.fps_den))
    return int(round(seconds * 25))


def match_report(markdown: str, said: Sequence[Word], scenes: List, cut=None) -> Dict:
    """
    The whole comparison: a row for each spoken line, the lines added on the
    day, moved scenes, suggested chapters and proposed script changes.
    `scenes` are the project's scene cards in script order.
    """
    lines = spoken_lines(markdown)
    match = match_words(lines, said)
    starts = scene_starts(match, said)
    moved = set(moved_scenes(starts))

    def scene_card(number: int):
        return scenes[number] if 0 <= number < len(scenes) else None

    rows = []
    for result in match.lines:
        card = scene_card(result.line.scene)
        rows.append({
            "line": result.line.index,
            "scene_id": card.id if card is not None else None,
            "text": result.line.text,
            "status": result.status,
            "said": said_text(said, result.said) if result.status != "said" else "",
            "seconds": float(said[result.start].get("start", 0)) if result.said else None,
        })
    added = [{"after_line": run.after_line, "text": said_text(said, run.words),
              "seconds": float(said[run.words[0]].get("start", 0))}
             for run in match.added if run.moved_line is None]
    chapters = []
    for number, seconds in sorted(starts.items(), key=lambda item: item[1]):
        card = scene_card(number)
        if card is None:
            continue
        chapters.append({"scene_id": card.id, "title": card.title, "seconds": seconds,
                         "start_frame": seconds_to_frame(cut, seconds) if cut is not None else None,
                         "moved": number in moved})
    counts = {status: sum(1 for row in rows if row["status"] == status)
              for status in ("said", "changed", "dropped", "moved")}
    counts["added"] = len(added)
    return {
        "script_hash": script_hash(markdown),
        "counts": counts,
        "lines": rows,
        "added": added,
        "moved_scenes": [scene_card(n).id for n in sorted(moved) if scene_card(n) is not None],
        "chapters": chapters,
        "changes": proposed_changes(match, said),
    }


def updated_script(markdown: str, said: Sequence[Word], change_ids: Sequence[str]) -> str:
    """The script with the chosen proposed changes made, matched afresh."""
    lines = spoken_lines(markdown)
    match = match_words(lines, said)
    wanted = set(change_ids)
    chosen = [change for change in proposed_changes(match, said) if change["id"] in wanted]
    return apply_changes(markdown, lines, chosen)
