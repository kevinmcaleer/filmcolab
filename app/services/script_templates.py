"""
Script templates (issue #321): a starting shape for a new project's script.

FilmColab's own templates are markdown files in app/script_templates/, listed
here with the video fields they set (issue #196). A person's own templates are
ScriptTemplate rows, saved from one of their projects. Template keys are the
file's name for FilmColab's, and "mine-<id>" for a person's own.
"""
import re
from pathlib import Path
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import ScriptTemplate, User

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "script_templates"

# A person keeps at most this many templates of their own
MAX_OWN_TEMPLATES = 20

BUILT_IN = [
    {"key": "tutorial", "name": "Tutorial", "description": "Hook, what you'll learn, steps, recap. About 8m.",
     "video_format": "tutorial", "hook_style": "Show the result first", "target_seconds": 480},
    {"key": "build", "name": "Build video", "description": "Hook, intro, parts, build, code, outro. About 12m.",
     "video_format": "build", "hook_style": "Show the finished build", "target_seconds": 720},
    {"key": "review", "name": "Review", "description": "Hook, what it is, hands-on, verdict. About 10m.",
     "video_format": "review", "hook_style": "Tease the verdict", "target_seconds": 600},
    {"key": "short", "name": "Short", "description": "Hook, one idea, call to action. Under 60s.",
     "video_format": None, "hook_style": "One-line hook", "target_seconds": 50},
    {"key": "livestream", "name": "Livestream", "description": "Run-of-show: welcome, segments, questions. About 1h.",
     "video_format": None, "hook_style": None, "target_seconds": 3600},
]

OWN_KEY = re.compile(r"^mine-(\d+)$")
TITLE_LINE = re.compile(r"^//\s*Title\s*:[^\n]*\n?", re.I)


def built_in_markdown(key: str) -> str:
    return (TEMPLATE_DIR / f"{key}.md").read_text(encoding="utf-8")


def own_templates(db: Session, user: User) -> List[ScriptTemplate]:
    return db.query(ScriptTemplate).filter(ScriptTemplate.user_id == user.id).order_by(ScriptTemplate.id).all()


def own_summary(template: ScriptTemplate) -> dict:
    return {"key": f"mine-{template.id}", "id": template.id, "name": template.name,
            "description": template.description, "mine": True, "video_format": template.video_format,
            "hook_style": template.hook_style, "target_seconds": template.target_seconds}


def list_templates(db: Session, user: User) -> List[dict]:
    """FilmColab's templates, then the person's own, without their scripts."""
    return [{**t, "id": None, "mine": False} for t in BUILT_IN] + [own_summary(t) for t in own_templates(db, user)]


def find_template(db: Session, user: User, key: str) -> Optional[dict]:
    """The template with this key, with its script, or None. Only the person's own templates are theirs."""
    for template in BUILT_IN:
        if template["key"] == key:
            return {**template, "markdown": built_in_markdown(key)}
    match = OWN_KEY.match(key or "")
    if match:
        row = db.query(ScriptTemplate).filter(ScriptTemplate.id == int(match.group(1)),
                                              ScriptTemplate.user_id == user.id).first()
        if row:
            return {**own_summary(row), "markdown": row.markdown}
    return None


def without_title(markdown: str) -> str:
    """The script without its first-line `// Title:`, which a new project writes itself."""
    return TITLE_LINE.sub("", markdown or "", count=1).lstrip("\n")


def script_for_project(template: dict, title: str) -> str:
    return f"// Title: {title}\n\n{without_title(template['markdown'])}"
