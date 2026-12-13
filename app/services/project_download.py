"""
Download a project as a folder of markdown notes (issue #462), in the shape
an Obsidian production folder has, so the Obsidian import (#461) reads it
back to an equal project:

    <Title>/
        00 Creative Direction - <Title>.md
        01 Script - <Title>.md
        07 Brief - <Title>.md   (each document kind by its vault number)
        <Note title>.md         (notes, unnumbered)
        attachments/doc-....jpg (pictures the notes show, linked relatively)

Every file starts with front matter: tags, series, topics and date.
"""
import io
import re
import zipfile
from datetime import date
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import CreativeDecision, Storyboard
from app.services import document_kinds as kinds
from app.services.creative_direction import direction_of, fields_of
from app.services.media_storage import get_storage
from app.services.project_documents import project_documents

PICTURE_REF = re.compile(r"!\[([^\]]*)\]\(fc-picture:([\w/.-]+)\)")
UNSAFE = re.compile(r'[\\/:*?"<>|#^\[\]]+')
ATTACHMENTS = "attachments"


def safe_name(text: str, fallback: str = "Untitled") -> str:
    """A file or folder name that works on Mac, Windows and in Obsidian links."""
    name = UNSAFE.sub(" ", text or "").strip(" .")
    return re.sub(r"\s+", " ", name)[:120] or fallback


def _yaml(value: str) -> str:
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


def front_matter(storyboard: Storyboard, kind: str) -> str:
    lines = ["---", "tags:", "  - filmcolab", f"  - {kind.replace('_', '-')}"]
    if storyboard.series:
        lines.append(f"series: {_yaml(f'[[{storyboard.series}]]')}")
    if storyboard.tags:
        lines.append("topics:")
        lines += [f"  - {_yaml(tag)}" for tag in storyboard.tags]
    when = storyboard.target_publish_date or (storyboard.created_at.date() if storyboard.created_at else date.today())
    lines += [f"date: {when.isoformat()}", "---", ""]
    return "\n".join(lines)


def _cell(text: Optional[str]) -> str:
    return (text or "").replace("|", "/").replace("\n", " ").strip()


def direction_note(storyboard: Storyboard, direction, decisions: List[CreativeDecision]) -> str:
    """The creative direction in the sections and bullets the import reads (`direction_from_note`)."""
    values = fields_of(direction)
    parts = [f"# Creative Direction - {storyboard.title}", "", "## Locked title"]
    if values["working_title"]:
        parts.append(f'- **Working title:** "{values["working_title"]}"')
    if values["ab_title"]:
        parts.append(f'- **Approved A/B:** "{values["ab_title"]}"')
    for number, title in enumerate(values["title_shortlist"] or [], 1):
        parts.append(f'{number}. "{title}"')
    pillar_lines = [f"- **{label}:** {values[name]}" for name, label in (("pillar", "Pillar"), ("audience", "Audience"))
                    if values[name]]
    if pillar_lines:
        parts += ["", "## Pillar & audience"] + pillar_lines
    for heading, name in (("Tone", "tone"), ("Mention caps & do-not-mention", "mention_limits")):
        if values[name]:
            parts += ["", f"## {heading}", values[name].strip()]
    chosen = [f"- **{label}:** {' '.join(values[name].split())}" for name, label in (("hook", "Hook"), ("thumbnail", "Thumbnail"))
              if values[name]]
    if chosen:
        parts += ["", "## Chosen options"] + chosen
    if values["notes"]:
        parts += ["", "## Open items", values["notes"].strip()]
    parts += ["", "## Decision Log", "", "| Date | Decision | Why | By |", "|---|---|---|---|"]
    for row in decisions:
        when = row.decided_at.strftime("%Y-%m-%d") if row.decided_at else ""
        parts.append(f"| {when} | {_cell(row.decision)} | {_cell(row.why)} | {_cell(row.decided_by)} |")
    return "\n".join(parts) + "\n"


def read_picture(key: str) -> Optional[bytes]:
    """A stored picture's bytes, from the disk or the bucket; None when it is gone."""
    storage = get_storage()
    path = storage.local_path(key)
    if path is not None:
        return path.read_bytes() if path.exists() else None
    client = getattr(storage, "client", None)
    if client is None:  # pragma: no cover - no other backend
        return None
    try:  # pragma: no cover - needs a bucket
        return client.get_object(Bucket=storage.bucket, Key=key)["Body"].read()
    except Exception:  # pragma: no cover
        return None


def _with_pictures(markdown: str, pictures: Dict[str, Optional[bytes]]) -> str:
    """`fc-picture:<key>` links become `attachments/<name>`, the picture kept for the zip."""
    def swap(match):
        key = match.group(2)
        name = key.rsplit("/", 1)[-1]
        if key not in pictures:
            pictures[key] = read_picture(key)
        if pictures[key] is None:
            return match.group(0)
        return f"![{match.group(1)}]({ATTACHMENTS}/{name})"
    return PICTURE_REF.sub(swap, markdown or "")


def project_files(db: Session, storyboard: Storyboard) -> Tuple[str, List[Tuple[str, bytes]]]:
    """(folder name, [(path in the folder, bytes)]) for the project."""
    title = safe_name(storyboard.title)
    files: List[Tuple[str, bytes]] = []
    pictures: Dict[str, Optional[bytes]] = {}
    taken = set()

    def add(name: str, kind: str, body: str):
        base, n = name, 2
        while name.lower() in taken:
            name = f"{base} {n}"
            n += 1
        taken.add(name.lower())
        files.append((f"{name}.md", (front_matter(storyboard, kind) + body).encode("utf-8")))

    direction = direction_of(db, storyboard)
    decisions = db.query(CreativeDecision).filter(CreativeDecision.storyboard_id == storyboard.id) \
        .order_by(CreativeDecision.decided_at, CreativeDecision.id).all()
    if direction is not None or decisions:
        add(f"00 Creative Direction - {title}", "creative-direction", direction_note(storyboard, direction, decisions))
    from app.services.script_sync import storyboard_markdown
    add(f"01 Script - {title}", "script", _with_pictures(storyboard_markdown(db, storyboard), pictures))
    for document in project_documents(db, storyboard.id):
        markdown = _with_pictures(document.markdown or "", pictures)
        if document.kind == kinds.NOTE:
            add(safe_name(document.title, "Note"), "note", markdown)
        else:
            number = kinds.VAULT_NUMBERS[document.kind]
            # Named by its kind, which is what the import reads from the name
            add(f"{number:02d} {kinds.label(document.kind)} - {title}", document.kind, markdown)
    for key, data in pictures.items():
        if data is not None:
            files.append((f"{ATTACHMENTS}/{key.rsplit('/', 1)[-1]}", data))
    return title, files


def project_zip(db: Session, storyboard: Storyboard) -> Tuple[str, bytes]:
    """(file name, zip bytes): one folder named after the project."""
    folder, files = project_files(db, storyboard)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, data in files:
            archive.writestr(f"{folder}/{path}", data)
    return f"{folder}.zip", buffer.getvalue()
