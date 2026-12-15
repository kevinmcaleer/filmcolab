"""
Live script edits from several devices, put in one order (issue #588).

An edit is a text operation over the whole script, as a list of parts:

- a positive int keeps that many characters,
- a string inserts it,
- a negative int deletes that many characters.

It must cover the script it was made on exactly (its base length). Two edits
made on the same text at the same time are brought together with
``transform``, which shifts each past the other so both are kept: typing is
never thrown away. This is the operational transform of ot.js and Google Wave
with the server as the one authority, so no edits need to cross between
clients directly.

The parts are the same in ``app/static/js/script_ot.js`` (issue #589). The
module has no FastAPI or database in it and is tested on its own.
"""
from typing import Dict, List, Optional, Tuple, Union

Part = Union[int, str]
Operation = List[Part]

# Edits kept so a device a little behind can still be caught up
LOG_LIMIT = 500


class EditError(ValueError):
    """An edit that is not well formed or doesn't fit the text."""


class StaleEdit(Exception):
    """An edit made on a version older than the room still remembers."""


def is_retain(part: Part) -> bool:
    return isinstance(part, int) and not isinstance(part, bool) and part > 0


def is_delete(part: Part) -> bool:
    return isinstance(part, int) and not isinstance(part, bool) and part < 0


def is_insert(part: Part) -> bool:
    return isinstance(part, str) and part != ""


def _push(op: Operation, part: Part) -> None:
    """Add a part, merging it with the last one where they are the same kind."""
    if part == 0 or part == "":
        return
    if op:
        last = op[-1]
        if (is_retain(last) and is_retain(part)) or (is_delete(last) and is_delete(part)):
            op[-1] = last + part
            return
        if is_insert(last) and is_insert(part):
            op[-1] = last + part
            return
        # An insert goes before a delete at the same place, so equal edits look the same
        if is_delete(last) and is_insert(part):
            if len(op) >= 2 and is_insert(op[-2]):
                op[-2] = op[-2] + part
            else:
                op.insert(len(op) - 1, part)
            return
    op.append(part)


def normalise(parts: object) -> Operation:
    """A well-formed operation from what a device sent, or EditError."""
    if not isinstance(parts, list):
        raise EditError("An edit is a list of parts")
    op: Operation = []
    for part in parts:
        if not (is_retain(part) or is_delete(part) or is_insert(part)):
            raise EditError("Each part keeps, inserts or deletes")
        _push(op, part)
    return op


def base_length(op: Operation) -> int:
    """The length of the text the operation applies to."""
    return sum(abs(p) for p in op if not isinstance(p, str))


def target_length(op: Operation) -> int:
    """The length of the text after it."""
    return sum(p if is_retain(p) else len(p) for p in op if not is_delete(p))


def from_splice(length: int, at: int, removed: int, inserted: str) -> Operation:
    """The operation that replaces `removed` characters at `at` with `inserted`, in a text of `length`."""
    if not (0 <= at and 0 <= removed and at + removed <= length):
        raise EditError("The change is outside the script")
    op: Operation = []
    _push(op, at)
    _push(op, inserted)
    _push(op, -removed)
    _push(op, length - at - removed)
    return op


def apply(text: str, op: Operation) -> str:
    """The text with the operation applied."""
    if base_length(op) != len(text):
        raise EditError("The edit doesn't fit the script")
    out, index = [], 0
    for part in op:
        if is_retain(part):
            out.append(text[index:index + part])
            index += part
        elif is_insert(part):
            out.append(part)
        else:
            index -= part
    return "".join(out)


def transform(a: Operation, b: Operation) -> Tuple[Operation, Operation]:
    """
    Two edits made on the same text: returns (a', b') such that applying a
    then b' gives the same text as b then a'. Where both insert at the same
    place, a's text comes first.
    """
    if base_length(a) != base_length(b):
        raise EditError("The edits were made on different texts")
    a_out: Operation = []
    b_out: Operation = []
    ia, ib = iter(a), iter(b)
    pa, pb = next(ia, None), next(ib, None)
    while pa is not None or pb is not None:
        if pa is not None and is_insert(pa):
            _push(a_out, pa)
            _push(b_out, len(pa))
            pa = next(ia, None)
            continue
        if pb is not None and is_insert(pb):
            _push(a_out, len(pb))
            _push(b_out, pb)
            pb = next(ib, None)
            continue
        if pa is None or pb is None:
            raise EditError("The edits were made on different texts")
        if is_retain(pa) and is_retain(pb):
            step = min(pa, pb)
            _push(a_out, step)
            _push(b_out, step)
        elif is_delete(pa) and is_delete(pb):
            # Both deleted the same characters: nothing left to do for either
            step = min(-pa, -pb)
        elif is_delete(pa):  # b kept what a deletes
            step = min(-pa, pb)
            _push(a_out, -step)
        else:  # a kept what b deletes
            step = min(pa, -pb)
            _push(b_out, -step)
        pa = _rest(pa, step) or next(ia, None)
        pb = _rest(pb, step) or next(ib, None)
    return a_out, b_out


def _rest(part: int, step: int) -> Optional[int]:
    """What is left of a keep or delete part after `step` characters, or None."""
    left = part - step if part > 0 else part + step
    return left or None


def transform_index(index: int, op: Operation, own: bool = False) -> int:
    """
    Where a caret at `index` moves to after the operation. Text inserted right
    at the caret goes before it, unless the caret is the one typing (`own`).
    """
    new, at = index, 0
    for part in op:
        if at > index or (at == index and own and is_insert(part)):
            break
        if is_retain(part):
            at += part
        elif is_insert(part):
            new += len(part)
        else:
            new -= min(-part, index - at)
            at -= part
    return max(new, 0)


class ScriptRoom:
    """
    One project's script while it is open live: the text everyone has, its
    version (one more for each edit), and the last edits, to shift late ones.
    """

    def __init__(self, text: str, version: int = 0):
        self.text = text
        self.version = version
        self.log: List[Operation] = []

    @property
    def oldest(self) -> int:
        """The oldest version an edit can still be made on."""
        return self.version - len(self.log)

    def receive(self, base: int, op: Operation) -> Operation:
        """
        Take an edit made on version `base`: shift it past the edits made
        since, apply it, and return it as applied (what the others need).
        Raises StaleEdit when `base` is too old or new, EditError when it
        doesn't fit.
        """
        if not isinstance(base, int) or isinstance(base, bool) or not self.oldest <= base <= self.version:
            raise StaleEdit()
        for done in self.log[base - self.oldest:]:
            op, _ = transform(op, done)
        self.text = apply(self.text, op)
        self.version += 1
        self.log.append(op)
        del self.log[:-LOG_LIMIT]
        return op

    def replace(self, text: str) -> Optional[Operation]:
        """
        Bring in a change made outside the live room (a card moved on the
        storyboard, the API) as one edit everyone applies. None when the text
        is the same.
        """
        if text == self.text:
            return None
        start = 0
        old = self.text
        while start < min(len(old), len(text)) and old[start] == text[start]:
            start += 1
        old_end, new_end = len(old), len(text)
        while old_end > start and new_end > start and old[old_end - 1] == text[new_end - 1]:
            old_end -= 1
            new_end -= 1
        op = from_splice(len(old), start, old_end - start, text[start:new_end])
        return self.receive(self.version, op)


class ScriptRooms:
    """The live script rooms, by storyboard id."""

    def __init__(self):
        self.rooms: Dict[int, ScriptRoom] = {}

    def get(self, storyboard_id: int) -> Optional[ScriptRoom]:
        return self.rooms.get(storyboard_id)

    def open(self, storyboard_id: int, text: str) -> ScriptRoom:
        """The room, made from the stored script when nobody has it open yet."""
        room = self.rooms.get(storyboard_id)
        if room is None:
            room = self.rooms[storyboard_id] = ScriptRoom(text)
        return room

    def close(self, storyboard_id: int) -> None:
        self.rooms.pop(storyboard_id, None)
