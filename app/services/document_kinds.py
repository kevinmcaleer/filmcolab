"""
The kinds of project document (issue #454), in the order the video pipeline
writes them. Each kind keeps the number its note has in an Obsidian
production folder, so a download (#462) and an import (#461) line up with
the vault: "07 Brief - Grover.md" is the brief.

`group` is the part of the work the document belongs to, which groups the list.
"note" is the one kind a project can have many of.
"""
from typing import Dict, List, Optional

NOTE = "note"

# (key, label, vault number, group)
KINDS = [
    ("brief", "Brief", 7, "develop"),
    ("talking_points", "Talking points", 6, "develop"),
    ("research", "Research", 4, "develop"),
    ("outline", "Outline", 8, "develop"),
    ("hook", "Hook", 9, "develop"),
    ("thumbnail", "Thumbnail ideas", 10, "develop"),
    ("script_review", "Script review", 11, "script"),
    ("fact_check", "Fact check", 12, "script"),
    ("impact_score", "Impact score", 13, "script"),
    ("shot_list", "Shot list", 2, "production"),
    ("graphics", "Graphics", 3, "production"),
    ("build_log", "Build log", 5, "production"),
    ("script_notes", "Script notes", 18, "production"),
    ("blog_post", "Blog post", 15, "publish"),
    ("description", "YouTube description", 14, "publish"),
    ("social_posts", "Social posts", 16, "publish"),
    ("newsletter", "Newsletter", 17, "publish"),
    (NOTE, "Note", 19, "notes"),
]

KIND_KEYS = [key for key, _, _, _ in KINDS]
LABELS: Dict[str, str] = {key: label for key, label, _, _ in KINDS}
VAULT_NUMBERS: Dict[str, int] = {key: number for key, _, number, _ in KINDS}
GROUPS: Dict[str, str] = {key: group for key, _, _, group in KINDS}
GROUP_LABELS = {"develop": "Develop", "script": "Script", "production": "Production", "publish": "Publish", "notes": "Notes"}
ORDER: Dict[str, int] = {key: index for index, key in enumerate(KIND_KEYS)}


def is_kind(kind: Optional[str]) -> bool:
    return kind in LABELS


def label(kind: str) -> str:
    return LABELS.get(kind, LABELS[NOTE])


def kind_list() -> List[dict]:
    """Every kind with its label, group and vault number, in pipeline order."""
    return [{"key": key, "label": name, "group": group, "number": number} for key, name, number, group in KINDS]
