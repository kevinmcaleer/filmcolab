"""The physical-things word list and its builder (issue #357)."""
from pathlib import Path

from scripts.build_things import OUTPUT, OVERRIDES, apply_overrides, read_synsets, render, words_from_wordnet

# A six-synset WordNet: entity > artifact > {tool > crowbar, clothing > coat}, entity > person > guard,
# and "guard" again as a tool
DATA_NOUN = """  1 licence line
00000001 03 n 01 entity 0 000 | root
00000002 06 n 01 artifact 0 001 @ 00000001 n 0000 | made thing
00000003 06 n 01 tool 0 001 @ 00000002 n 0000 | a tool
00000004 06 n 02 crowbar 0 pry_bar 0 001 @ 00000003 n 0000 | a bar
00000005 06 n 01 clothing 0 001 @ 00000002 n 0000 | worn
00000006 06 n 01 coat 0 001 @ 00000005 n 0000 | a coat
00000007 18 n 01 person 0 001 @ 00000001 n 0000 | a human
00000008 18 n 01 guard 0 001 @ 00000007 n 0000 | watches
00000009 06 n 01 guard 1 001 @ 00000003 n 0000 | a shield
00000010 09 n 01 idea 0 001 @ 00000001 n 0000 | a thought
"""
INDEX_NOUN = """  1 licence line
crowbar n 1 1 @ 1 0 00000004
pry_bar n 1 1 @ 1 0 00000004
coat n 1 1 @ 1 0 00000006
guard n 2 1 @ 2 1 00000008 00000009
idea n 1 1 @ 1 0 00000010
"""


def _wordnet(tmp_path):
    (tmp_path / "data.noun").write_text(DATA_NOUN)
    (tmp_path / "index.noun").write_text(INDEX_NOUN)
    return tmp_path


def test_synsets_are_read_with_their_parents(tmp_path):
    synsets = read_synsets(_wordnet(tmp_path))
    assert synsets["00000004"] == (6, "crowbar", ["00000003"])


def test_words_get_a_category_from_what_they_sit_under(tmp_path):
    words = words_from_wordnet(_wordnet(tmp_path))
    assert words == {"crowbar": "p", "pry bar": "p", "coat": "w"}


def test_overrides_add_move_and_remove():
    words = apply_overrides({"coat": "w", "pocket": "p"}, "# note\np van # a vehicle really\nv van\n- pocket\n\n")
    assert words == {"coat": "w", "van": "v"}


def test_an_unknown_override_is_refused():
    try:
        apply_overrides({}, "x van")
    except ValueError as error:
        assert "x van" in str(error)
    else:
        raise AssertionError("expected a ValueError")


def test_render_is_one_sorted_word_a_line():
    assert render({"van": "v", "coat": "w"}) == "wcoat\nvvan\n"


def test_the_built_list_follows_the_overrides_file():
    """Fails when things_overrides.txt was changed without rebuilding things.txt."""
    built = {line[1:]: line[0] for line in OUTPUT.read_text().splitlines()}
    assert len(built) > 15000
    assert apply_overrides(dict(built), OVERRIDES.read_text()) == built
    assert Path(OUTPUT).read_text() == render(built)
