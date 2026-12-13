"""
Two-column (AV) script: what is seen beside what is said (issue #367).

YouTube and commercial scripts are often read this way. The script already
says which lines are shots and which are spoken, so this is a view of it, not
new data: `av_script` groups the script into rows, one per shot, and
`render_av_pdf` draws them as a PDF with the picture on the left, the sound on
the right and a running time down the side.

What counts as spoken follows the teleprompter: lines under an `@NAME` cue
are said, and in a script with no cues anywhere the plain text is what the
presenter says.
"""
import io
import logging
import re
from dataclasses import dataclass, field
from typing import List, Tuple

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas

from app.services.script_parser import (
    CUE_COMMENT, DEFAULT_WORDS_PER_MINUTE, insert_missing_shot_markers, parse_editor_scenes, parse_script,
)
from app.services.shot_kinds import SHOT_KIND_LABELS, shot_kind

logger = logging.getLogger(__name__)

# Kinds of line in a column
HEADING, TEXT, CUE, NAME, ASIDE = "heading", "text", "cue", "name", "aside"
Line = Tuple[str, str]

CHARACTER_CUE = re.compile(r"^@\s*(\S.*)$")


@dataclass
class AvRow:
    number: int
    start: int  # seconds from the start of the script
    seconds: int
    picture: List[Line] = field(default_factory=list)
    sound: List[Line] = field(default_factory=list)


@dataclass
class AvSection:
    title: str
    rows: List[AvRow] = field(default_factory=list)


@dataclass
class AvScript:
    title: str
    sections: List[AvSection] = field(default_factory=list)
    seconds: int = 0
    words_per_minute: int = DEFAULT_WORDS_PER_MINUTE


def clock(seconds: int) -> str:
    return f"{seconds // 60}:{seconds % 60:02d}"


def shot_heading(camera_direction: str, title: str) -> str:
    """"Talking head: Hook", or the direction as written when it names no kind."""
    kind = shot_kind(camera_direction)
    label = SHOT_KIND_LABELS[kind] if kind else (camera_direction or "Shot").capitalize()
    if title and title.strip().upper() != (camera_direction or "").strip().upper():
        return f"{label}: {title.strip()}"
    return label


def split_shot(content: str, plain_is_spoken: bool) -> Tuple[List[Line], List[Line]]:
    """A shot's text as (picture lines, sound lines)."""
    picture: List[Line] = []
    sound: List[Line] = []
    speaking = False
    paragraph: List[str] = []

    def end_paragraph():
        if paragraph:
            (sound if plain_is_spoken else picture).append((TEXT, " ".join(paragraph)))
            paragraph.clear()

    for raw in (content or "").split("\n"):
        line = raw.strip()
        if not line:
            end_paragraph()
            speaking = False
            continue
        if line.startswith("//"):
            cue = CUE_COMMENT.match(line)
            if cue and cue.group(2).strip():
                end_paragraph()
                label = "B-roll" if cue.group(1).lower().startswith("b") else "On screen"
                picture.append((CUE, f"{label}: {cue.group(2).strip()}"))
            continue
        name = CHARACTER_CUE.match(line)
        if name:
            end_paragraph()
            sound.append((NAME, name.group(1).strip().upper()))
            speaking = True
            continue
        if line.startswith(">>"):
            end_paragraph()
            picture.append((ASIDE, line.lstrip("> ").strip()))
            continue
        if speaking:
            sound.append((ASIDE if re.fullmatch(r"\(.*\)", line) else TEXT, line))
            continue
        paragraph.append(line)
    end_paragraph()
    return picture, sound


def av_script(markdown: str, title: str = "", words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> AvScript:
    """The script as sections of rows, one row per shot, timed at the reading speed."""
    markdown, _ = insert_missing_shot_markers(markdown or "")
    words_per_minute = words_per_minute or DEFAULT_WORDS_PER_MINUTE
    plain_is_spoken = not any(CHARACTER_CUE.match(line.strip()) for line in markdown.split("\n"))
    script = AvScript(title=parse_script(markdown).title or title or "Script", words_per_minute=words_per_minute)

    number = 0
    for scene in parse_editor_scenes(markdown, words_per_minute):
        section = AvSection(title=scene.title)
        for shot in scene.shots:
            number += 1
            picture, sound = split_shot(shot.content, plain_is_spoken)
            row = AvRow(number=number, start=script.seconds, seconds=shot.duration or 0,
                        picture=[(HEADING, shot_heading(shot.camera_direction or "", shot.title))] + picture,
                        sound=sound)
            script.seconds += row.seconds
            section.rows.append(row)
        if section.rows:
            script.sections.append(section)
    return script


# ---- PDF ----

FONT, FONT_BOLD, FONT_ITALIC = "Helvetica", "Helvetica-Bold", "Helvetica-Oblique"
FONTS = {HEADING: FONT_BOLD, TEXT: FONT, CUE: FONT_ITALIC, NAME: FONT_BOLD, ASIDE: FONT_ITALIC}
PAGE_WIDTH, PAGE_HEIGHT = A4
MARGIN = 0.75 * inch
TIME_WIDTH = 0.7 * inch
GUTTER = 0.2 * inch
COLUMN_WIDTH = (PAGE_WIDTH - 2 * MARGIN - TIME_WIDTH - 2 * GUTTER) / 2
PICTURE_LEFT = MARGIN + TIME_WIDTH + GUTTER
SOUND_LEFT = PICTURE_LEFT + COLUMN_WIDTH + GUTTER
RULE_GREY = 0.75
QUIET_GREY = 0.4


class AvPDF:
    """Draws the rows top to bottom, starting new pages as needed."""

    def __init__(self, script: AvScript, font_size: int):
        self.script = script
        self.font_size = max(8, min(14, font_size))
        self.leading = self.font_size * 1.35
        self.buffer = io.BytesIO()
        self.canvas = canvas.Canvas(self.buffer, pagesize=A4, pageCompression=1)
        self.canvas.setTitle(script.title)
        self.canvas.setCreator("FilmColab")
        self.page_number = 0
        self.y = 0.0

    def start_page(self):
        if self.page_number:
            self.canvas.showPage()
        self.page_number += 1
        c = self.canvas
        self.y = PAGE_HEIGHT - MARGIN
        if self.page_number == 1:
            c.setFont(FONT_BOLD, self.font_size + 5)
            for line in simpleSplit(self.script.title, FONT_BOLD, self.font_size + 5, PAGE_WIDTH - 2 * MARGIN):
                c.drawString(MARGIN, self.y - self.font_size, line)
                self.y -= (self.font_size + 5) * 1.3
            c.setFont(FONT, self.font_size)
            c.setFillGray(QUIET_GREY)
            shots = sum(len(section.rows) for section in self.script.sections)
            c.drawString(MARGIN, self.y - self.font_size,
                         f"{shots} shot{'' if shots == 1 else 's'}, about {clock(self.script.seconds)} "
                         f"at {self.script.words_per_minute} words a minute")
            c.setFillGray(0)
            self.y -= self.leading * 2
        else:
            c.setFont(FONT, self.font_size - 1)
            c.setFillGray(QUIET_GREY)
            c.drawString(MARGIN, PAGE_HEIGHT - MARGIN * 0.6, self.script.title[:90])
            c.setFillGray(0)
        c.setFont(FONT, self.font_size - 1)
        c.setFillGray(QUIET_GREY)
        c.drawRightString(PAGE_WIDTH - MARGIN, MARGIN * 0.6, str(self.page_number))
        # Column names on every page
        c.drawString(MARGIN, self.y - self.font_size, "Time")
        c.drawString(PICTURE_LEFT, self.y - self.font_size, "Picture")
        c.drawString(SOUND_LEFT, self.y - self.font_size, "Sound")
        c.setFillGray(0)
        self.y -= self.leading
        self.rule(0)

    def rule(self, grey: float = RULE_GREY):
        self.canvas.setStrokeGray(grey)
        self.canvas.setLineWidth(0.5)
        self.canvas.line(MARGIN, self.y - 5, PAGE_WIDTH - MARGIN, self.y - 5)
        self.y -= 8

    def room(self) -> int:
        return int((self.y - MARGIN) // self.leading)

    def wrap(self, lines: List[Line]) -> List[Line]:
        wrapped: List[Line] = []
        for index, (kind, text) in enumerate(lines):
            # A speaker's name stands clear of the lines before it
            if kind == NAME and index:
                wrapped.append((TEXT, ""))
            wrapped.extend((kind, part) for part in simpleSplit(text, FONTS[kind], self.font_size, COLUMN_WIDTH) or [""])
        return wrapped

    def lines_in(self, row: AvRow) -> int:
        return max(len(self.wrap(row.picture)), len(self.wrap(row.sound)), 3)

    def section(self, title: str, first_row: AvRow):
        # A heading is not left alone at the foot of a page
        if self.room() < 3 + min(self.lines_in(first_row), 8):
            self.start_page()
        self.y -= self.leading * 0.5
        self.canvas.setFont(FONT_BOLD, self.font_size + 1)
        for line in simpleSplit(title.upper(), FONT_BOLD, self.font_size + 1, PAGE_WIDTH - 2 * MARGIN):
            self.y -= self.leading
            self.canvas.drawString(MARGIN, self.y, line)
        self.rule()

    def row(self, row: AvRow):
        picture = self.wrap(row.picture)
        sound = self.wrap(row.sound)
        count = max(len(picture), len(sound), 3)
        # A short row stays whole; a long one needs three lines to start
        if self.room() < min(count, 3) or (count <= 8 and self.room() < count):
            self.start_page()
        time_lines = [(HEADING, f"{row.number}"), (TEXT, clock(row.start)), (CUE, f"{row.seconds}s")]
        for index in range(count):
            if self.room() < 1:
                self.start_page()
            self.y -= self.leading
            for left, lines in ((MARGIN, time_lines), (PICTURE_LEFT, picture), (SOUND_LEFT, sound)):
                if index < len(lines) and lines[index][1]:
                    kind, text = lines[index]
                    self.canvas.setFont(FONTS[kind], self.font_size)
                    self.canvas.setFillGray(QUIET_GREY if kind in (CUE, ASIDE) else 0)
                    self.canvas.drawString(left, self.y, text)
        self.canvas.setFillGray(0)
        self.rule()

    def finish(self) -> bytes:
        self.canvas.showPage()
        self.canvas.save()
        return self.buffer.getvalue()


def render_av_pdf(markdown: str, title: str = "", font_size: int = 10,
                  words_per_minute: int = DEFAULT_WORDS_PER_MINUTE) -> bytes:
    """PDF bytes for the script as two columns."""
    script = av_script(markdown, title, words_per_minute)
    pdf = AvPDF(script, font_size)
    pdf.start_page()
    for section in script.sections:
        pdf.section(section.title, section.rows[0])
        for row in section.rows:
            pdf.row(row)
    data = pdf.finish()
    logger.info("Rendered two-column script PDF: %d pages, %d bytes", pdf.page_number, len(data))
    return data
