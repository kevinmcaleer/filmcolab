"""
FCPXML Generator Service - Generates Final Cut Pro XML files from storyboards.

Creates FCPXML 1.11 compatible files with:
- Each scene and shot as a separate clip, in story order; note cards go in
  their scene's clip note
- Native caption track with script/dialogue content
- Header text overlays with card metadata
- Duration matching card duration settings
"""
import re
import xml.etree.ElementTree as ET
from xml.dom import minidom
from typing import List, Optional, Dict
from dataclasses import dataclass, field
from datetime import datetime

from app.services.script_parser import CUE_LABELS, shot_cues, shot_notes, without_comments
from app.services.shot_kinds import shot_kind_label

XML_INVALID_CHARACTERS = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f]")


@dataclass
class FCPXMLCard:
    """Card data for FCPXML export."""
    id: int
    title: str
    card_type: str
    duration: int  # seconds
    markdown_content: Optional[str] = None
    camera_direction: Optional[str] = None
    position: int = 0
    placeholder_filename: Optional[str] = None  # Filename of placeholder image
    parent_card_id: Optional[int] = None  # Parent scene ID for shots
    scene_number: int = 0  # Scene number for grouping
    shot_status: str = "planned"  # planned, filmed or edited: sets the shot's to-do marker
    shoot_note: Optional[str] = None
    # Production notes for the clip's note in the inspector (issue #209)
    cast: List[str] = field(default_factory=list)
    props: List[str] = field(default_factory=list)
    locations: List[str] = field(default_factory=list)
    # The scene's note cards, which go in its clip note rather than on the timeline (issue #141)
    notes: List[str] = field(default_factory=list)


def is_note(card: FCPXMLCard) -> bool:
    return (card.card_type or "").lower() == "note"


def clip_seconds(card: FCPXMLCard) -> int:
    """How long a card's clip runs: its length, or 5s when it has none."""
    return card.duration or 5


class FCPXMLGenerator:
    """Generates FCPXML files from storyboard data."""

    # Frame rate settings (25fps for simplicity)
    VERSION = "1.11"
    FRAME_RATE = 25
    FRAME_DURATION = "100/2500s"  # 1/25 second

    # Video format
    WIDTH = 1920
    HEIGHT = 1080

    def __init__(self, storyboard_title: str, storyboard_description: Optional[str] = None,
                 media_folder: str = "Media"):
        self.storyboard_title = storyboard_title
        self.storyboard_description = storyboard_description or ""
        self.resource_counter = 1
        self.media_folder = media_folder  # Relative path to media folder

    def _next_resource_id(self) -> str:
        """Generate next resource ID."""
        rid = f"r{self.resource_counter}"
        self.resource_counter += 1
        return rid

    def _seconds_to_fcptime(self, seconds: int) -> str:
        """Convert seconds to FCPXML time format."""
        # Use frame-based timing: seconds * 2500 / 100 = frames at 25fps
        frames = seconds * self.FRAME_RATE
        return f"{frames * 100}/2500s"

    def _clean_text_for_xml(self, text: str) -> str:
        """Clean text for safe XML inclusion.

        Note: ElementTree handles XML escaping automatically, so we just need
        to clean up the text without manual escaping.
        """
        if not text:
            return ""
        # Remove control characters that can break XML
        # Keep printable characters, newlines, and tabs
        cleaned = ''.join(c for c in text if c.isprintable() or c in '\n\t')
        return cleaned

    def _extract_dialogue(self, markdown_content: Optional[str]) -> str:
        """Extract dialogue and action text from markdown content."""
        if not markdown_content:
            return ""

        lines = []
        for line in markdown_content.split('\n'):
            line = line.strip()
            # Skip comments and empty lines
            if not line or line.startswith('//') or line.startswith('>'):
                continue
            # Skip scene headers and transitions
            if line.startswith('###') or line.startswith('>>'):
                continue
            # Include dialogue (lines after @CHARACTER) and action
            lines.append(line)

        return '\n'.join(lines)

    def _split_into_caption_chunks(self, text: str, max_lines: int = 2) -> List[str]:
        """Split text into chunks of max_lines for FCP caption compatibility.

        Final Cut Pro captions cannot exceed 2 lines of text.
        This method splits longer text into multiple caption segments.
        """
        if not text:
            return [""]

        lines = [line for line in text.split('\n') if line.strip()]

        if len(lines) <= max_lines:
            return ['\n'.join(lines)]

        chunks = []
        for i in range(0, len(lines), max_lines):
            chunk = '\n'.join(lines[i:i + max_lines])
            chunks.append(chunk)

        return chunks if chunks else [""]

    def _frames_to_fcptime(self, frames: int) -> str:
        """Convert frame count to FCPXML time format."""
        return f"{frames * 100}/2500s"

    def generate(self, cards: List[FCPXMLCard]) -> str:
        """Generate FCPXML document from cards."""
        cards = [card for card in cards if not is_note(card)]
        fcpxml, resources, format_id, title_effect_id = self._document()

        # No location: Final Cut imports into the library you choose (issue #141)
        library = ET.SubElement(fcpxml, 'library')

        # Create event
        event = ET.SubElement(library, 'event',
            name=self.storyboard_title,
            uid=self._generate_uid()
        )

        # Create project
        project = ET.SubElement(event, 'project',
            name=self.storyboard_title,
            uid=self._generate_uid(),
            modDate=datetime.now().strftime("%Y-%m-%d %H:%M:%S -0000")
        )

        # Calculate total duration
        total_duration = sum(clip_seconds(card) for card in cards) if cards else 10

        sequence = self._sequence(project, format_id, total_duration)
        self._fill_spine(ET.SubElement(sequence, 'spine'), cards, title_effect_id)

        # Convert to string with pretty printing
        return self._prettify(fcpxml)

    def _document(self):
        """The root element and the resources every export shares: the video format and the title effect."""
        fcpxml = ET.Element('fcpxml', version=self.VERSION)
        resources = ET.SubElement(fcpxml, 'resources')
        format_id = self._next_resource_id()
        ET.SubElement(resources, 'format',
            id=format_id,
            name="FFVideoFormat1080p25",
            frameDuration=self.FRAME_DURATION,
            width=str(self.WIDTH),
            height=str(self.HEIGHT),
            colorSpace="1-1-1 (Rec. 709)"
        )
        title_effect_id = self._next_resource_id()
        ET.SubElement(resources, 'effect',
            id=title_effect_id,
            name="Basic Title",
            uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"
        )
        return fcpxml, resources, format_id, title_effect_id

    def _sequence(self, parent: ET.Element, format_id: str, total_duration: int) -> ET.Element:
        return ET.SubElement(parent, 'sequence',
            format=format_id,
            duration=self._seconds_to_fcptime(total_duration),
            tcStart="0s",
            tcFormat="NDF",
            audioLayout="stereo",
            audioRate="48k"
        )

    def generate_clip(self, cards: List[FCPXMLCard], name: str) -> str:
        """
        FCPXML for dragging onto a Final Cut timeline: the cards as one compound
        clip (a ref-clip of a media sequence), with no library, event or project,
        so Final Cut inserts it where it is dropped.
        """
        cards = [card for card in cards if not is_note(card)]
        fcpxml, resources, format_id, title_effect_id = self._document()
        total_duration = sum(clip_seconds(card) for card in cards) or 1
        media = ET.SubElement(resources, 'media',
            id=self._next_resource_id(),
            name=name,
            uid=self._generate_uid()
        )
        sequence = self._sequence(media, format_id, total_duration)
        self._fill_spine(ET.SubElement(sequence, 'spine'), cards, title_effect_id)
        ET.SubElement(fcpxml, 'ref-clip',
            ref=media.get('id'),
            name=name,
            duration=self._seconds_to_fcptime(total_duration)
        )
        return self._prettify(fcpxml)

    def generate_title_clip(self, text: str, seconds: float, lower_third: bool = False) -> str:
        """
        FCPXML for dragging a line of the script onto a Final Cut timeline as a
        Basic Title (issue #386): white text, centred, or low on the frame for
        a lower third. It arrives as a compound clip, like shot drags; Break
        Apart Clip Items leaves the plain title.
        """
        text = self._clean_text_for_xml(" ".join(str(text).split()))
        frames = max(self.FRAME_RATE // 2, round(seconds * self.FRAME_RATE))
        duration = self._frames_to_fcptime(frames)
        fcpxml, resources, format_id, title_effect_id = self._document()
        name = text[:60] or "Title"
        media = ET.SubElement(resources, 'media', id=self._next_resource_id(), name=name, uid=self._generate_uid())
        sequence = ET.SubElement(media, 'sequence', format=format_id, duration=duration, tcStart="0s",
                                 tcFormat="NDF", audioLayout="stereo", audioRate="48k")
        spine = ET.SubElement(sequence, 'spine')
        title = ET.SubElement(spine, 'title', name=name, offset="0s", ref=title_effect_id,
                              duration=duration, start="0s")
        if lower_third:
            ET.SubElement(title, 'param', name="Position", key="9999/999166631/999166633/1/100/101",
                          value="0 -380")
        ET.SubElement(title, 'param', name="Alignment", key="9999/999166631/999166633/2/354/999169573/401",
                      value="1 (Center)")
        style_id = "ts1"
        ET.SubElement(ET.SubElement(title, 'text'), 'text-style', ref=style_id).text = text
        style_def = ET.SubElement(title, 'text-style-def', id=style_id)
        ET.SubElement(style_def, 'text-style', font="Helvetica Neue", fontSize="48" if lower_third else "72",
                      fontFace="Medium", fontColor="1 1 1 1", alignment="center")
        ET.SubElement(fcpxml, 'ref-clip', ref=media.get('id'), name=name, duration=duration)
        return self._prettify(fcpxml)

    def _fill_spine(self, spine: ET.Element, cards: List[FCPXMLCard], title_effect_id: str) -> None:
        """Each card as a gap with its note, captions, header title and marker."""
        # Track current offset and scene info
        current_offset = 0
        current_scene_number = 0
        scene_start_offsets = {}  # Track scene start times for chapter markers

        # Add each card as a clip with text overlay
        for i, card in enumerate(cards):
            # Check if this is a new scene - add chapter marker
            if card.card_type.lower() == 'scene':
                current_scene_number += 1
                scene_start_offsets[current_scene_number] = current_offset
            card_duration = clip_seconds(card)

            # Use gap as the base - simpler and more compatible
            # The placeholder images are included in the ZIP for manual import
            gap = ET.SubElement(spine, 'gap',
                name=f"{i+1}. {card.title}",
                offset=self._seconds_to_fcptime(current_offset),
                duration=self._seconds_to_fcptime(card_duration),
                start="0s"
            )

            # DTD Order for gap: note?, then media elements, then markers

            # 1. Add card info as text annotation (note must come first)
            note = ET.SubElement(gap, 'note')
            note_text = f"Card #{i+1}: {card.title}"
            if card.camera_direction:
                note_text += f"\nCamera: {card.camera_direction}"
            kind_label = shot_kind_label(card.camera_direction) if card.card_type.lower() != 'scene' else None
            if kind_label:
                note_text += f"\nKind: {kind_label}"
            script = without_comments(card.markdown_content or "").strip()
            if script:
                note_text += f"\nScript: {script[:100]}..."
            for production_note in shot_notes(card.markdown_content or ""):
                note_text += f"\nNote: {production_note}"
            for cue_kind, cue_text in shot_cues(card.markdown_content or ""):
                note_text += f"\n{CUE_LABELS[cue_kind]}: {cue_text}"
            if card.shoot_note:
                note_text += f"\nFrom the shoot: {card.shoot_note}"
            for label, values in (("Cast", card.cast), ("Props", card.props), ("Locations", card.locations)):
                if values:
                    note_text += f"\n{label}: {', '.join(values)}"
            for card_note in card.notes:
                note_text += f"\nNote card: {card_note}"
            if card.placeholder_filename:
                note_text += f"\nPlaceholder: Media/{card.placeholder_filename}"
            note.text = note_text

            # Extract script content for captions
            script_text = self._extract_dialogue(card.markdown_content)
            if not script_text:
                script_text = card.title

            # Split text into 2-line chunks (FCP caption limit)
            caption_chunks = self._split_into_caption_chunks(script_text, max_lines=2)
            num_chunks = len(caption_chunks)

            # Calculate duration per caption in frames for precise timing
            total_frames = card_duration * self.FRAME_RATE
            frames_per_caption = total_frames // num_chunks
            remaining_frames = total_frames % num_chunks

            # Create a caption for each chunk
            caption_offset_frames = 0
            for chunk_idx, chunk_text in enumerate(caption_chunks):
                # Add remaining frames to the last caption
                chunk_frames = frames_per_caption
                if chunk_idx == num_chunks - 1:
                    chunk_frames += remaining_frames

                caption = ET.SubElement(gap, 'caption',
                    lane="-1",
                    offset=self._frames_to_fcptime(caption_offset_frames),
                    duration=self._frames_to_fcptime(chunk_frames),
                    role="iTT?captionFormat=ITT.en"
                )

                # Caption text content
                caption_text_elem = ET.SubElement(caption, 'text')
                caption_style_id = f"cs{i+1}_{chunk_idx}"
                caption_style = ET.SubElement(caption_text_elem, 'text-style', ref=caption_style_id)
                caption_style.text = self._clean_text_for_xml(chunk_text)

                # Caption text style definition
                caption_style_def = ET.SubElement(caption, 'text-style-def', id=caption_style_id)
                ET.SubElement(caption_style_def, 'text-style',
                    font="Helvetica Neue",
                    fontSize="48",
                    fontFace="Medium",
                    fontColor="1 1 1 1"
                )

                caption_offset_frames += chunk_frames

            # Add scene/shot header title at top
            header_title = ET.SubElement(gap, 'title',
                name=f"Header - {card.title}",
                lane="1",
                offset="0s",
                ref=title_effect_id,
                duration=self._seconds_to_fcptime(card_duration),
                start="0s"
            )

            # Position at top of screen - params must come before text
            ET.SubElement(header_title, 'param',
                name="Position",
                key="9999/999166631/999166633/1/100/101",
                value="0 450"
            )

            ET.SubElement(header_title, 'param',
                name="Flatten",
                key="9999/999166631/999166633/2/351",
                value="1"
            )

            ET.SubElement(header_title, 'param',
                name="Alignment",
                key="9999/999166631/999166633/2/354/999169573/401",
                value="1 (Center)"
            )

            # Header text - after params
            header_text_elem = ET.SubElement(header_title, 'text')
            header_style_id = f"ths{i+1}"
            header_style = ET.SubElement(header_text_elem, 'text-style', ref=header_style_id)

            # Build header: card number + type + title + camera
            header_parts = [f"#{i+1}"]
            if card.card_type:
                header_parts.append(f"[{card.card_type.upper()}]")
            header_parts.append(card.title)
            if card.camera_direction:
                header_parts.append(f"- {card.camera_direction}")
            header_style.text = self._clean_text_for_xml(" ".join(header_parts))

            # Header style definition (smaller, yellow, at top)
            header_style_def = ET.SubElement(header_title, 'text-style-def', id=header_style_id)
            ET.SubElement(header_style_def, 'text-style',
                font="Helvetica Neue",
                fontSize="36",
                fontFace="Medium",
                fontColor="1 1 0 1",
                backgroundColor="0 0 0 0.5",
                bold="1"
            )

            # 3. Add markers (must come after all media elements)
            if card.card_type.lower() == 'scene':
                # Add chapter marker for scene (blue color for visibility)
                ET.SubElement(gap, 'marker',
                    start="0s",
                    duration="100/2500s",
                    value=f"Scene {current_scene_number}: {card.title}",
                    completed="0",
                    note=f"SCENE: {card.title}"
                )
            else:
                # A shot's marker: a to-do once it is filmed, a completed to-do once edited (#199)
                ET.SubElement(gap, 'marker', **shot_marker_attributes(card))
                # The shot's kind as a keyword, so Final Cut can find every
                # talking head or B-roll shot (issue #325)
                if kind_label:
                    ET.SubElement(gap, 'keyword',
                        start="0s",
                        duration=self._seconds_to_fcptime(card_duration),
                        value=kind_label
                    )

            current_offset += card_duration


    def _prettify(self, elem: ET.Element) -> str:
        """Return a pretty-printed XML string."""
        # Control characters can't appear anywhere in XML 1.0, even escaped
        rough_string = XML_INVALID_CHARACTERS.sub("", ET.tostring(elem, encoding='unicode'))
        # Add XML declaration and DOCTYPE
        xml_declaration = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n\n'

        try:
            reparsed = minidom.parseString(rough_string)
            pretty = reparsed.toprettyxml(indent="  ")
            # Remove the default XML declaration from minidom
            lines = pretty.split('\n')
            if lines[0].startswith('<?xml'):
                lines = lines[1:]
            pretty = '\n'.join(lines)
            return xml_declaration + pretty
        except Exception:
            return xml_declaration + rough_string

    def _generate_uid(self) -> str:
        """Generate a unique ID for FCPXML elements."""
        import uuid
        return str(uuid.uuid4()).upper()


def generate_fcpxml_from_storyboard(storyboard, cards) -> str:
    """
    Generate FCPXML from a storyboard and its cards.

    Cards are expected in hierarchical order (scenes followed by their shots).

    Args:
        storyboard: Storyboard model instance
        cards: List of Card model instances (scenes and shots in order)

    Returns:
        FCPXML string
    """
    generator = FCPXMLGenerator(
        storyboard_title=storyboard.title,
        storyboard_description=storyboard.description
    )

    # Track scene numbers
    scene_number = 0

    fcpxml_cards = []
    for card in cards:
        card_type = card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type)
        if card_type.lower() == 'note':
            continue
        if card_type.lower() == 'scene':
            scene_number += 1

        fcpxml_cards.append(FCPXMLCard(
            id=card.id,
            title=card.title,
            card_type=card_type,
            duration=card.duration or 5,
            markdown_content=card.markdown_content,
            camera_direction=card.camera_direction,
            position=card.position,
            parent_card_id=getattr(card, 'parent_card_id', None),
            scene_number=scene_number
        ))

    return generator.generate(fcpxml_cards)


def shot_marker_attributes(card) -> dict:
    """
    The marker on a shot. Planned shots get a plain marker; filmed shots and
    shots needing a pickup an open to-do (still to do), and edited and cut
    shots a completed to-do (#385).
    """
    attributes = {"start": "0s", "duration": "100/2500s", "value": card.title}
    status = getattr(card, "shot_status", None) or "planned"
    if status in ("filmed", "pickup", "edited", "cut"):
        attributes["completed"] = "1" if status in ("edited", "cut") else "0"
        note = getattr(card, "shoot_note", None)
        if note:
            attributes["note"] = note
    return attributes


@dataclass
class CommentMarker:
    """A comment at a point of the edit, as a to-do marker (issue #211)."""
    seconds: float
    author: str
    text: str


def comment_markers_fcpxml(title: str, sequence_name: Optional[str], markers: List[CommentMarker]) -> str:
    """
    An FCPXML project holding one gap clip, as long as the comments reach, with
    an open to-do marker at each comment's time. Import it, then place the clip
    at the start of the edit (or connect it above) to see the comments there.
    """
    generator = FCPXMLGenerator(storyboard_title=title)
    rate = FCPXMLGenerator.FRAME_RATE
    frames = [max(0, round(marker.seconds * rate)) for marker in markers]
    length = max(frames + [0]) + rate  # one second past the last comment
    fcpxml = ET.Element('fcpxml', version="1.11")
    resources = ET.SubElement(fcpxml, 'resources')
    format_id = generator._next_resource_id()
    ET.SubElement(resources, 'format', id=format_id, name="FFVideoFormat1080p25",
                  frameDuration=FCPXMLGenerator.FRAME_DURATION, width=str(FCPXMLGenerator.WIDTH),
                  height=str(FCPXMLGenerator.HEIGHT), colorSpace="1-1-1 (Rec. 709)")
    event = ET.SubElement(fcpxml, 'event', name=f"{title} comments", uid=generator._generate_uid())
    project = ET.SubElement(event, 'project', name=f"{sequence_name or title} comments", uid=generator._generate_uid(),
                            modDate=datetime.now().strftime("%Y-%m-%d %H:%M:%S -0000"))
    sequence = ET.SubElement(project, 'sequence', format=format_id, duration=generator._frames_to_fcptime(length),
                             tcStart="0s", tcFormat="NDF", audioLayout="stereo", audioRate="48k")
    spine = ET.SubElement(sequence, 'spine')
    gap = ET.SubElement(spine, 'gap', name="FilmColab comments", offset="0s",
                        duration=generator._frames_to_fcptime(length), start="0s")
    for marker, frame in sorted(zip(markers, frames), key=lambda pair: pair[1]):
        first_line = " ".join(marker.text.split())
        ET.SubElement(gap, 'marker', start=generator._frames_to_fcptime(frame), duration="100/2500s",
                      value=f"{marker.author}: {first_line[:80]}", completed="0",
                      note=f"{marker.author}: {marker.text}")
    return generator._prettify(fcpxml)


@dataclass
class ScriptMarker:
    """A marker made from the script (issue #388): a scene's chapter or a shot's to-do."""
    seconds: float
    kind: str  # "chapter" or "todo"
    text: str
    note: str = ""


def script_markers_fcpxml(title: str, markers: List[ScriptMarker]) -> str:
    """
    An FCPXML project holding one gap clip as long as the edit, with a chapter
    marker at each scene and a to-do marker on each shot that asks for B-roll
    or on-screen text. Drop it at the start of the edit (or connect it above)
    and Final Cut's timeline index lists them (issue #388).
    """
    generator = FCPXMLGenerator(storyboard_title=title)
    rate = FCPXMLGenerator.FRAME_RATE
    frames = [max(0, round(marker.seconds * rate)) for marker in markers]
    length = max(frames + [0]) + rate
    fcpxml = ET.Element('fcpxml', version="1.11")
    resources = ET.SubElement(fcpxml, 'resources')
    format_id = generator._next_resource_id()
    ET.SubElement(resources, 'format', id=format_id, name="FFVideoFormat1080p25",
                  frameDuration=FCPXMLGenerator.FRAME_DURATION, width=str(FCPXMLGenerator.WIDTH),
                  height=str(FCPXMLGenerator.HEIGHT), colorSpace="1-1-1 (Rec. 709)")
    media = ET.SubElement(resources, 'media', id=generator._next_resource_id(), name=f"{title} markers",
                          uid=generator._generate_uid())
    sequence = ET.SubElement(media, 'sequence', format=format_id, duration=generator._frames_to_fcptime(length),
                             tcStart="0s", tcFormat="NDF", audioLayout="stereo", audioRate="48k")
    gap = ET.SubElement(ET.SubElement(sequence, 'spine'), 'gap', name="FilmColab script markers", offset="0s",
                        duration=generator._frames_to_fcptime(length), start="0s")
    for marker, frame in sorted(zip(markers, frames), key=lambda pair: pair[1]):
        value = " ".join(marker.text.split())[:80]
        attributes = {"start": generator._frames_to_fcptime(frame), "duration": "100/2500s", "value": value}
        if marker.note:
            attributes["note"] = marker.note
        if marker.kind == "chapter":
            ET.SubElement(gap, 'chapter-marker', posterOffset="0s", **attributes)
        else:
            ET.SubElement(gap, 'marker', completed="0", **attributes)
    ET.SubElement(fcpxml, 'ref-clip', ref=media.get('id'), name=f"{title} markers",
                  duration=generator._frames_to_fcptime(length))
    return generator._prettify(fcpxml)


@dataclass
class CaptionSpan:
    """One caption: its text and where it sits in the edit, in seconds (issue #389)."""
    start: float
    end: float
    text: str


# Lines of a shot that aren't said: directions, titles, speakers, parentheticals,
# comments and cues, scene headings and transitions
_UNSPOKEN = re.compile(r"^(!|#|@|//|>|\(.*\)$)")


def spoken_text(markdown: Optional[str]) -> str:
    """The lines of a shot that are said aloud, for captions (issue #389)."""
    return "\n".join(line.strip() for line in (markdown or "").split("\n")
                     if line.strip() and not _UNSPOKEN.match(line.strip()))


def script_captions(shots: List[tuple]) -> List[CaptionSpan]:
    """
    Captions made from the script: each shot's spoken lines, split into
    two-line chunks shared evenly over the shot. `shots` is (markdown, start,
    length) in edit order. Shots with nothing to say get none.
    """
    generator = FCPXMLGenerator(storyboard_title="Captions")
    spans = []
    for markdown, start, length in shots:
        text = spoken_text(markdown)
        if not text or length <= 0:
            continue
        chunks = generator._split_into_caption_chunks(text, max_lines=2)
        each = length / len(chunks)
        for index, chunk in enumerate(chunks):
            spans.append(CaptionSpan(start + index * each, start + (index + 1) * each, chunk))
    return spans


def captions_fcpxml(title: str, spans: List[CaptionSpan]) -> str:
    """The captions on a gap as long as the edit, to drop at its start (issue #389)."""
    generator = FCPXMLGenerator(storyboard_title=title)
    rate = FCPXMLGenerator.FRAME_RATE
    length = max([round(span.end * rate) for span in spans] + [0]) + rate
    fcpxml = ET.Element('fcpxml', version="1.11")
    resources = ET.SubElement(fcpxml, 'resources')
    format_id = generator._next_resource_id()
    ET.SubElement(resources, 'format', id=format_id, name="FFVideoFormat1080p25",
                  frameDuration=FCPXMLGenerator.FRAME_DURATION, width=str(FCPXMLGenerator.WIDTH),
                  height=str(FCPXMLGenerator.HEIGHT), colorSpace="1-1-1 (Rec. 709)")
    media = ET.SubElement(resources, 'media', id=generator._next_resource_id(), name=f"{title} captions",
                          uid=generator._generate_uid())
    sequence = ET.SubElement(media, 'sequence', format=format_id, duration=generator._frames_to_fcptime(length),
                             tcStart="0s", tcFormat="NDF", audioLayout="stereo", audioRate="48k")
    gap = ET.SubElement(ET.SubElement(sequence, 'spine'), 'gap', name="FilmColab captions", offset="0s",
                        duration=generator._frames_to_fcptime(length), start="0s")
    for index, span in enumerate(spans):
        start = round(span.start * rate)
        frames = max(1, round(span.end * rate) - start)
        caption = ET.SubElement(gap, 'caption', lane="-1", offset=generator._frames_to_fcptime(start),
                                duration=generator._frames_to_fcptime(frames), role="iTT?captionFormat=ITT.en")
        style_id = f"cap{index + 1}"
        ET.SubElement(ET.SubElement(caption, 'text'), 'text-style', ref=style_id).text = \
            generator._clean_text_for_xml(span.text)
        ET.SubElement(ET.SubElement(caption, 'text-style-def', id=style_id), 'text-style',
                      font="Helvetica Neue", fontSize="48", fontFace="Medium", fontColor="1 1 1 1")
    ET.SubElement(fcpxml, 'ref-clip', ref=media.get('id'), name=f"{title} captions",
                  duration=generator._frames_to_fcptime(length))
    return generator._prettify(fcpxml)


def srt_time(seconds: float) -> str:
    millis = max(0, round(seconds * 1000))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    secs, millis = divmod(millis, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def captions_srt(spans: List[CaptionSpan]) -> str:
    """The same captions as an SRT file (issue #389)."""
    blocks = [f"{index}\n{srt_time(span.start)} --> {srt_time(span.end)}\n{span.text}\n"
              for index, span in enumerate(spans, start=1)]
    return "\n".join(blocks)
