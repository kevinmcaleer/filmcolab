"""
Screenplay PDF renderer for md2script markdown, so the Script tab works with no
outside service. Lays the parsed script out in standard screenplay format:
Courier, 1.5" left margin, dialogue indented under a centred-ish character cue,
transitions on the right, a title page from the front matter and page numbers.
The text stays vector (searchable) because reportlab draws it as PDF text.
"""
import io
import logging
from typing import List, Tuple

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas

from app.services.script_parser import (
    ACTION, CHARACTER, DIALOGUE, PARENTHETICAL, SCENE_HEADING, SHOT, SHOT_TITLE,
    TRANSITION, ParsedScript, ScriptElement, parse_script,
)

logger = logging.getLogger(__name__)

FONT = "Courier"
FONT_BOLD = "Courier-Bold"
PAGE_WIDTH, PAGE_HEIGHT = A4
TOP_MARGIN = 1.0 * inch
BOTTOM_MARGIN = 1.0 * inch
LEFT_MARGIN = 1.5 * inch
RIGHT_MARGIN = 1.0 * inch

# Per element: left edge (from the page edge) and width, in inches
COLUMNS = {
    SCENE_HEADING: (1.5, 6.0),
    SHOT: (1.5, 6.0),
    ACTION: (1.5, 6.0),
    CHARACTER: (3.7, 3.0),
    PARENTHETICAL: (3.1, 2.0),
    DIALOGUE: (2.5, 3.5),
    TRANSITION: (1.5, 6.0),
}
# Blank lines before an element (dialogue and parentheticals sit under their cue)
SPACE_BEFORE = {SCENE_HEADING: 1, SHOT: 1, ACTION: 1, CHARACTER: 1, TRANSITION: 1,
                PARENTHETICAL: 0, DIALOGUE: 0}
MIN_FONT_SIZE, MAX_FONT_SIZE = 8, 18


class ScreenplayPDF:
    """Draws elements top to bottom, starting new pages as needed."""

    def __init__(self, title: str, font_size: int):
        self.font_size = max(MIN_FONT_SIZE, min(MAX_FONT_SIZE, font_size))
        self.line_height = self.font_size
        self.buffer = io.BytesIO()
        self.canvas = canvas.Canvas(self.buffer, pagesize=A4, pageCompression=1)
        self.canvas.setTitle(title or "Screenplay")
        self.canvas.setCreator("FilmColab")
        self.page_number = 0
        self.title_pages = 0
        self.y = 0.0
        self.at_page_top = True

    # ---- pages ----

    def start_page(self):
        if self.page_number:
            self.canvas.showPage()
        self.page_number += 1
        self.y = PAGE_HEIGHT - TOP_MARGIN
        self.at_page_top = True
        # Screenplays number every script page but the first, top right; the
        # title page is not counted
        number = self.page_number - self.title_pages
        if number > 1:
            self.canvas.setFont(FONT, self.font_size)
            self.canvas.drawRightString(PAGE_WIDTH - RIGHT_MARGIN, PAGE_HEIGHT - 0.5 * inch, f"{number}.")

    def lines_left(self) -> int:
        return int((self.y - BOTTOM_MARGIN) // self.line_height)

    # ---- text ----

    def wrap(self, kind: str, text: str) -> List[str]:
        _, width = COLUMNS[kind]
        return simpleSplit(text, FONT, self.font_size, width * inch) or [""]

    def draw_lines(self, kind: str, lines: List[str], bold: bool = False):
        left, width = COLUMNS[kind]
        self.canvas.setFont(FONT_BOLD if bold else FONT, self.font_size)
        for line in lines:
            self.y -= self.line_height
            if kind == TRANSITION:
                self.canvas.drawRightString((left + width) * inch, self.y, line)
            else:
                self.canvas.drawString(left * inch, self.y, line)
        self.at_page_top = False

    def space(self, kind: str):
        if not self.at_page_top:
            self.y -= SPACE_BEFORE[kind] * self.line_height

    # ---- elements ----

    def element(self, kind: str, text: str, keep_with_next: int = 0):
        """Draw one element; keep_with_next reserves lines for what must follow it."""
        lines = self.wrap(kind, text)
        needed = len(lines) + (0 if self.at_page_top else SPACE_BEFORE[kind]) + keep_with_next
        if needed > self.lines_left():
            if kind == ACTION and len(lines) > 2 and self.lines_left() - SPACE_BEFORE[kind] >= 2:
                # Long action paragraphs break across pages
                self.space(kind)
                while lines:
                    fit = max(self.lines_left(), 1)
                    self.draw_lines(kind, lines[:fit])
                    lines = lines[fit:]
                    if lines:
                        self.start_page()
                return
            self.start_page()
        self.space(kind)
        self.draw_lines(kind, lines, bold=kind == SCENE_HEADING)

    def speech(self, cue: str, parts: List[ScriptElement]):
        """A character cue with its parentheticals and dialogue, split with (MORE)/(CONT'D)."""
        wrapped: List[Tuple[str, str]] = []
        for part in parts:
            wrapped.extend((part.kind, line) for line in self.wrap(part.kind, part.text))

        # The cue keeps up to three lines of speech with it, so a speech that
        # must break still leaves two lines and (MORE) on this page
        self.element(CHARACTER, cue, keep_with_next=min(len(wrapped), 3))
        while wrapped:
            room = self.lines_left()
            if len(wrapped) <= room:
                for kind, line in wrapped:
                    self.draw_lines(kind, [line])
                return
            # Leave a line for (MORE)
            take = max(room - 1, 1)
            for kind, line in wrapped[:take]:
                self.draw_lines(kind, [line])
            wrapped = wrapped[take:]
            self.draw_lines(CHARACTER, ["(MORE)"])
            self.start_page()
            self.draw_lines(CHARACTER, self.wrap(CHARACTER, f"{cue} (CONT'D)"))

    def title_page(self, script: ParsedScript):
        self.start_page()
        self.title_pages = 1
        title = (script.title or "Untitled").upper()
        self.canvas.setFont(FONT_BOLD, self.font_size)
        y = PAGE_HEIGHT * 0.62
        for line in simpleSplit(title, FONT_BOLD, self.font_size, 6.0 * inch):
            self.canvas.drawCentredString(PAGE_WIDTH / 2, y, line)
            y -= self.line_height
        self.canvas.setFont(FONT, self.font_size)
        details = [f"{key.title()}: {value}" for key, value in script.metadata.items() if key != "title" and value]
        y = BOTTOM_MARGIN + self.line_height * len(details)
        for detail in details:
            for line in simpleSplit(detail, FONT, self.font_size, 6.0 * inch):
                self.canvas.drawString(LEFT_MARGIN, y, line)
                y -= self.line_height

    def finish(self) -> bytes:
        self.canvas.showPage()
        self.canvas.save()
        return self.buffer.getvalue()


def render_script_pdf(markdown: str, title: str = "", font_size: int = 12) -> bytes:
    """PDF bytes for an md2script markdown script."""
    script = parse_script(markdown)
    pdf = ScreenplayPDF(script.title or title, font_size)
    if script.title or script.metadata:
        pdf.title_page(script)
    pdf.start_page()

    elements = [e for e in script.elements if e.kind != SHOT_TITLE]
    index = 0
    while index < len(elements):
        element = elements[index]
        if element.kind == CHARACTER:
            parts = []
            index += 1
            while index < len(elements) and elements[index].kind in (PARENTHETICAL, DIALOGUE):
                parts.append(elements[index])
                index += 1
            pdf.speech(element.text, parts)
            continue
        # Scene headings and shots are not left alone at the foot of a page
        keep = 2 if element.kind in (SCENE_HEADING, SHOT) else 0
        pdf.element(element.kind, element.text, keep_with_next=keep)
        index += 1

    data = pdf.finish()
    logger.info("Rendered script PDF: %d pages, %d bytes", pdf.page_number, len(data))
    return data
