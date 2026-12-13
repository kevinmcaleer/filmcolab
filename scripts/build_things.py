"""
Build app/static/data/things.txt: the nouns that name a physical thing, each
with a breakdown category (issue #357).

    python scripts/build_things.py path/to/wordnet/dict

The dict folder is Princeton WordNet 3.x (data.noun and index.noun), for
example node_modules/wordnet-db/dict after `npm install --no-save wordnet-db`.
A noun is kept when one of its three commonest senses sits under artifact,
food, clothing, vehicle or animal, unless its commonest sense is a person;
the category comes from which. Then
scripts/things_overrides.txt adds, moves and removes words by hand.

Categories: p prop, w wardrobe, v vehicle, a animal, s set piece (furniture).
"""
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "app" / "static" / "data" / "things.txt"
OVERRIDES = Path(__file__).resolve().parent / "things_overrides.txt"
SENSES_READ = 3
# Most specific first: a raincoat is wardrobe before it is a prop
ORDER = "wvasp"
FOOD_FILE = 13  # WordNet's lexicographer file for noun.food


def read_synsets(dict_dir: Path) -> dict:
    """offset -> (lexicographer file, first word, hypernym offsets)"""
    synsets = {}
    for line in (dict_dir / "data.noun").read_text().splitlines():
        if line.startswith("  "):
            continue
        fields = line.split("|")[0].split()
        word_count = int(fields[3], 16)
        at = 4 + 2 * word_count
        pointer_count = int(fields[at])
        pointers = [fields[at + 1 + 4 * i: at + 5 + 4 * i] for i in range(pointer_count)]
        hypernyms = [target for symbol, target, _pos, _source in pointers if symbol in ("@", "@i")]
        synsets[fields[0]] = (int(fields[1]), fields[4].lower(), hypernyms)
    return synsets


def categoriser(synsets: dict):
    @lru_cache(maxsize=None)
    def ancestors(offset: str) -> frozenset:
        _file, word, hypernyms = synsets[offset]
        names = {word}
        for parent in hypernyms:
            names |= ancestors(parent)
        return frozenset(names)

    def category(offset: str):
        above = ancestors(offset)
        if "person" in above:
            return "person"
        if above & {"clothing", "footwear", "garment", "headdress"}:
            return "w"
        if above & {"vehicle", "craft"}:
            return "v"
        if "animal" in above:
            return "a"
        if above & {"furniture", "furnishing"}:
            return "s"
        if above & {"structure", "room", "way", "area", "geological_formation", "facility", "land", "location"}:
            return None  # places belong to scene headings, not the props list
        if synsets[offset][0] == FOOD_FILE or above & {"food", "beverage", "artifact"}:
            return "p"
        return None

    return category


def words_from_wordnet(dict_dir: Path) -> dict:
    category = categoriser(read_synsets(dict_dir))
    words = {}
    for line in (dict_dir / "index.noun").read_text().splitlines():
        if line.startswith("  "):
            continue
        fields = line.split()
        sense_count, pointer_count = int(fields[2]), int(fields[3])
        offsets = fields[6 + pointer_count: 6 + pointer_count + sense_count]
        found = [c for c in (category(offset) for offset in offsets[:SENSES_READ]) if c]
        if found and found[0] == "person":
            continue  # a guard is first a person, whatever else the word can mean
        found = [c for c in found if c != "person"]
        if found:
            words[fields[0].replace("_", " ")] = min(found, key=ORDER.index)
    return words


def apply_overrides(words: dict, text: str) -> dict:
    """`p van` adds or moves a word; `- pocket` removes one; `#` starts a comment."""
    for raw in text.splitlines():
        line = raw.split("#")[0].strip()
        if not line:
            continue
        mark, word = line.split(None, 1)
        word = word.strip().lower()
        if mark == "-":
            words.pop(word, None)
        elif mark in ORDER:
            words[word] = mark
        else:
            raise ValueError(f"Unknown override: {raw!r}")
    return words


def render(words: dict) -> str:
    return "".join(f"{category}{word}\n" for word, category in sorted(words.items()))


def main(dict_dir: str) -> None:
    words = apply_overrides(words_from_wordnet(Path(dict_dir)), OVERRIDES.read_text())
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(render(words))
    sys.stdout.write(f"{len(words)} words written to {OUTPUT.relative_to(ROOT)}\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
