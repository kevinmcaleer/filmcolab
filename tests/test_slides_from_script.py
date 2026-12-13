"""Start the slides from the script (epic #451, issue #446)."""
from app.services.slides_from_script import merge_sections, script_sections, short_hash, split_blocks, join_blocks

SCRIPT = """// Title: Robot arm
### Hook
! TALKING HEAD
Ever wanted a robot arm on your desk?
// On screen: Robot arm for £50
// B-roll: the arm waving

### What you need
! TOP DOWN
- A Raspberry Pi Pico
* Four servos
1. Some 3D printed parts
// Note: not a slide

### What you need
Second section with the same name.

### Outro
See you next time.
"""


def keys(sections):
    return [s.key for s in sections]


class TestSections:
    def test_a_title_slide_then_one_per_section(self):
        sections = script_sections(SCRIPT, "Build a robot arm", "On your desk\\nfor £50")
        assert keys(sections) == ["title", "hook", "what-you-need", "what-you-need-2", "outro"]
        assert sections[0].markdown.split("\n")[1:] == ["# Build a robot arm", "## On your desk\\nfor £50"]

    def test_bullets_come_from_on_screen_cues_and_list_lines(self):
        sections = script_sections(SCRIPT, "Arm")
        assert sections[1].bullets == ["Robot arm for £50"]
        assert sections[2].bullets == ["A Raspberry Pi Pico", "Four servos", "Some 3D printed parts"]
        assert sections[4].bullets == []
        assert sections[2].markdown == (f"<!-- section: what-you-need {sections[2].hash} -->\n# What you need\n\n"
                                        "- A Raspberry Pi Pico\n- Four servos\n- Some 3D printed parts")

    def test_the_hash_follows_the_sections_text(self):
        before = script_sections(SCRIPT, "Arm")
        after = script_sections(SCRIPT.replace("Four servos", "Six servos"), "Arm")
        assert [a.hash == b.hash for a, b in zip(before, after)] == [True, True, False, True, True]
        assert short_hash("a  \nb") == short_hash("a\nb\n")

    def test_a_script_with_no_sections_makes_a_title_slide(self):
        assert keys(script_sections("Just some words", "Arm", None)) == ["title"]
        assert script_sections("", "", None)[0].title == "Untitled"


class TestMerge:
    def test_an_empty_deck_gets_every_slide(self):
        sections = script_sections(SCRIPT, "Arm")
        deck, added = merge_sections("", sections)
        assert added == 5
        assert deck.count("\n---\n") == 4 and deck.endswith("\n")

    def test_running_twice_adds_nothing_and_keeps_edits(self):
        sections = script_sections(SCRIPT, "Arm")
        deck, _ = merge_sections("", sections)
        edited = deck.replace("- Four servos", "- Four MG90 servos (edited)") + "\n---\n\n# My own slide\n"
        again, added = merge_sections(edited, sections)
        assert (again, added) == (edited, 0)

    def test_a_new_section_goes_after_the_one_before_it(self):
        sections = script_sections(SCRIPT, "Arm")
        deck, _ = merge_sections("", [s for s in sections if s.key != "what-you-need"])
        deck = deck.replace("# Hook", "# Hook (my words)")
        merged, added = merge_sections(deck, sections)
        assert added == 1
        titles = [line for line in merged.split("\n") if line.startswith("# ")]
        assert titles == ["# Arm", "# Hook (my words)", "# What you need", "# What you need", "# Outro"]

    def test_hand_written_slides_stay_and_new_ones_go_at_the_end(self):
        sections = script_sections("### Intro\nHi", "Arm")
        merged, added = merge_sections("# My opener\n", sections[1:])
        assert added == 1
        assert merged.startswith("# My opener\n\n---\n\n<!-- section: intro")

    def test_the_title_slide_goes_first_and_sections_follow_it(self):
        sections = script_sections("### Intro\nHi", "Arm")
        merged, _ = merge_sections("# My opener\n", sections)
        assert merged.startswith("\n<!-- section: title")
        assert merged.index("section: title") < merged.index("section: intro") < merged.index("# My opener")

    def test_blocks_round_trip_exactly(self):
        text = "# A\n  ---  \n```\n---\n```\n---\n# B"
        assert join_blocks(*split_blocks(text)) == text
        assert len(split_blocks(text)[0]) == 3


class TestEndpoints:
    def project(self, client, headers, script=SCRIPT):
        sb = client.post("/api/storyboards", headers=headers, json={"title": "Robot arm", "description": "On your desk"}).json()["id"]
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=headers, json={"markdown": script})
        return sb

    def test_sections_and_making_slides(self, client, auth_headers):
        sb = self.project(client, auth_headers)
        sections = client.get(f"/api/storyboards/{sb}/slides/script-sections", headers=auth_headers).json()
        assert [s["key"] for s in sections] == ["title", "hook", "what-you-need", "what-you-need-2", "outro"]
        made = client.post(f"/api/storyboards/{sb}/slides/from-script", headers=auth_headers).json()
        assert (made["added"], made["slides"]) == (5, 5)
        again = client.post(f"/api/storyboards/{sb}/slides/from-script", headers=auth_headers).json()
        assert (again["added"], again["markdown"]) == (0, made["markdown"])

    def test_a_new_section_is_added_and_the_old_deck_kept_as_a_version(self, client, auth_headers):
        sb = self.project(client, auth_headers)
        client.post(f"/api/storyboards/{sb}/slides/from-script", headers=auth_headers)
        client.put(f"/api/script/storyboards/{sb}/markdown", headers=auth_headers,
                   json={"markdown": SCRIPT + "\n### Bonus\n- One more thing\n"})
        made = client.post(f"/api/storyboards/{sb}/slides/from-script", headers=auth_headers).json()
        assert made["added"] == 1 and "# Bonus\n\n- One more thing" in made["markdown"]
        assert len(client.get(f"/api/storyboards/{sb}/slides/versions", headers=auth_headers).json()) == 1

    def test_viewers_cannot_make_slides(self, client, auth_headers, premium_auth_headers):
        sb = self.project(client, auth_headers)
        assert client.post(f"/api/storyboards/{sb}/slides/from-script", headers=premium_auth_headers).status_code == 403
