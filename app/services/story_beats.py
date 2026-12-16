"""
Story beats in the script, read on the server (the story helper cards write
them as ``// Beat: Setback`` lines inside a section).

The Final Cut panel's Footage tab shows which beats have footage, so the
cards hierarchy carries each scene's beats. The rules mirror ``scriptBeats``
in ``app/static/js/story_beats.js``.
"""
import re
from typing import Dict, List

SECTION_LINE = re.compile(r"^\s*###(?!#)\s*(.*?)\s*$")
BEAT_LINE = re.compile(r"^\s*//\s*beats?\s*:\s*(.+?)\s*$", re.IGNORECASE)


def section_beats(markdown: str) -> List[Dict]:
    """Each section of the script in order: ``{"title", "beats"}``. Beats above the first heading are left out."""
    sections: List[Dict] = []
    for line in (markdown or "").split("\n"):
        heading = SECTION_LINE.match(line)
        if heading:
            sections.append({"title": heading.group(1), "beats": []})
            continue
        beat = BEAT_LINE.match(line)
        if beat and sections:
            name = " ".join(beat.group(1).split())
            if name.lower() not in [known.lower() for known in sections[-1]["beats"]]:
                sections[-1]["beats"].append(name)
    return sections


def add_scene_beats(markdown: str, scenes: List[Dict]) -> None:
    """
    Sets ``beats`` on each scene dict. Sections and scenes are the same list
    when the script is in step with the cards; when their counts differ, a
    scene takes the beats of the first unused section with its title.
    """
    sections = section_beats(markdown)
    if len(sections) == len(scenes):
        for scene, section in zip(scenes, sections):
            scene["beats"] = section["beats"]
        return
    used = set()
    for scene in scenes:
        scene["beats"] = []
        title = (scene.get("title") or "").strip().lower()
        for index, section in enumerate(sections):
            if index not in used and section["title"].strip().lower() == title:
                used.add(index)
                scene["beats"] = section["beats"]
                break
