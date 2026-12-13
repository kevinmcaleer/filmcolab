"""
List Generators Service - Generates shot lists, call sheets, and props lists from storyboards.

These production documents help organize filmmaking logistics based on
card metadata assignments (cast, props, locations).
"""
import csv
import io
import logging
import re
from html import escape
from typing import List, Dict, Any, Optional, Set
from dataclasses import dataclass, field
from datetime import datetime
from sqlalchemy.orm import Session, joinedload

from app.models import Card, Storyboard
from app.models.character import Character, CardCast, CharacterActor, Actor
from app.models.production import Location, CardLocation, Prop, CardProp
from app.services.script_props import props_in
from app.services.card_order import ordered_cards, story_index

logger = logging.getLogger(__name__)


# How a shot status reads in the HTML shot list (#385)
STATUS_WORDS = {"pickup": "Needs pickup", "cut": "Cut from the edit"}


@dataclass
class ShotListItem:
    """A single shot/scene in the shot list."""
    card_id: int
    position: int
    card_type: str
    title: str
    description: Optional[str] = None
    duration: Optional[int] = None
    camera_direction: Optional[str] = None
    dialogue: Optional[str] = None
    cast: List[str] = field(default_factory=list)
    locations: List[str] = field(default_factory=list)
    props: List[Dict[str, Any]] = field(default_factory=list)
    status: str = "planned"
    shoot_note: Optional[str] = None


@dataclass
class CallSheetEntry:
    """An entry in the call sheet for a character/actor."""
    character_id: int
    character_name: str
    actor_id: Optional[int] = None
    actor_name: Optional[str] = None
    actor_contact: Optional[str] = None
    scenes: List[Dict[str, Any]] = field(default_factory=list)
    total_duration: int = 0


@dataclass
class PropsListItem:
    """A prop and all scenes it appears in."""
    prop_id: Optional[int]
    prop_name: str
    prop_description: Optional[str] = None
    scenes: List[Dict[str, Any]] = field(default_factory=list)
    total_quantity: int = 0


class ShotListGenerator:
    """Generates shot lists from storyboard data."""

    def __init__(self, db: Session, storyboard_id: int):
        self.db = db
        self.storyboard_id = storyboard_id

    def _extract_mentions(self, text: str) -> Set[str]:
        """Extract @character mentions from text."""
        if not text:
            return set()
        # Match @word patterns (character mentions)
        mentions = re.findall(r'@(\w+)', text)
        return set(m.lower() for m in mentions)

    def _extract_location_from_title(self, title: str) -> Optional[str]:
        """Extract location from scene heading (INT./EXT. LOCATION - TIME)."""
        if not title:
            return None

        # Match patterns like "INT. LOCATION - TIME" or "EXT. LOCATION - TIME"
        # Also handles "INT./EXT." or "I/E."
        pattern = r'^(?:###\s*)?(INT\.?/EXT\.?|EXT\.?/INT\.?|INT\.?|EXT\.?|I/E\.?)\s+(.+?)(?:\s+-\s+.+)?$'
        match = re.match(pattern, title.strip(), re.IGNORECASE)

        if match:
            int_ext = match.group(1).upper()
            location_name = match.group(2).strip()

            # Determine interior/exterior
            if 'INT' in int_ext and 'EXT' in int_ext:
                location_type = "Int/Ext"
            elif 'INT' in int_ext or int_ext.startswith('I/'):
                location_type = "Interior"
            else:
                location_type = "Exterior"

            return f"{location_name} ({location_type})"

        return None

    def generate(self) -> List[ShotListItem]:
        """Generate shot list from storyboard cards."""
        # Get all characters for this storyboard to build a lookup
        all_characters = self.db.query(Character).filter(
            Character.storyboard_id == self.storyboard_id
        ).all()
        # Build lookup by lowercase name
        char_lookup = {c.name.lower(): c.name for c in all_characters}

        order = story_index(self.db, self.storyboard_id)
        cards = sorted(self.db.query(Card).filter(
            Card.storyboard_id == self.storyboard_id
        ).options(
            joinedload(Card.cast).joinedload(CardCast.character),
            joinedload(Card.locations).joinedload(CardLocation.location),
            joinedload(Card.props).joinedload(CardProp.prop)
        ).all(), key=lambda card: order[card.id])

        shot_list = []
        for card in cards:
            # Get cast for this card from CardCast assignments
            cast_names = set()
            for card_cast in card.cast:
                if card_cast.character:
                    cast_names.add(card_cast.character.name)

            # Also extract @mentions from markdown content
            mentions = self._extract_mentions(card.markdown_content)
            for mention in mentions:
                if mention in char_lookup:
                    cast_names.add(char_lookup[mention])

            # Get locations for this card
            location_names = []

            # First, extract location from title (INT./EXT. format)
            title_location = self._extract_location_from_title(card.title)
            if title_location:
                location_names.append(title_location)

            # Also add explicitly assigned locations
            for card_loc in card.locations:
                if card_loc.location:
                    location_names.append(card_loc.location.name)

            # Get props for this card
            props_list = []
            for card_prop in card.props:
                if card_prop.prop:
                    props_list.append({
                        "name": card_prop.prop.name,
                        "quantity": card_prop.quantity
                    })
            # Props named in the shot's script (`// Prop:` lines)
            assigned = {p["name"].lower() for p in props_list}
            for prop in props_in(card.markdown_content):
                if prop.name.lower() not in assigned:
                    props_list.append({"name": prop.name, "quantity": prop.quantity})

            shot_list.append(ShotListItem(
                card_id=card.id,
                position=card.position,
                card_type=card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                title=card.title,
                description=card.markdown_content,
                duration=card.duration,
                camera_direction=card.camera_direction,
                dialogue=card.dialogue,
                cast=sorted(cast_names),
                locations=location_names,
                props=props_list,
                status=card.shot_status or "planned",
                shoot_note=card.shoot_note
            ))

        return shot_list

    def to_dict(self) -> Dict[str, Any]:
        """Generate shot list as dictionary for JSON export."""
        shot_list = self.generate()
        return {
            "storyboard_id": self.storyboard_id,
            "generated_at": datetime.now().isoformat(),
            "total_shots": len(shot_list),
            "total_duration": sum(s.duration or 0 for s in shot_list),
            "shots": [
                {
                    "number": i + 1,
                    "card_id": shot.card_id,
                    "type": shot.card_type,
                    "title": shot.title,
                    "description": shot.description,
                    "duration": shot.duration,
                    "camera": shot.camera_direction,
                    "dialogue": shot.dialogue,
                    "cast": shot.cast,
                    "locations": shot.locations,
                    "props": shot.props,
                    "status": shot.status,
                    "shoot_note": shot.shoot_note
                }
                for i, shot in enumerate(shot_list)
            ]
        }

    def to_html(self, storyboard_title: str = "Storyboard") -> str:
        """Generate shot list as HTML table."""
        shot_list = self.generate()
        total_duration = sum(s.duration or 0 for s in shot_list)

        rows = []
        for i, shot in enumerate(shot_list):
            cast_str = escape(", ".join(shot.cast)) if shot.cast else "-"
            locations_str = escape(", ".join(shot.locations)) if shot.locations else "-"
            props_str = escape(", ".join(f"{p['name']} (x{p['quantity']})" for p in shot.props)) if shot.props else "-"

            rows.append(f"""
            <tr>
                <td>{i + 1}</td>
                <td><span class="badge bg-secondary">{shot.card_type.upper()}</span></td>
                <td>{escape(shot.title or '')}</td>
                <td>{escape(STATUS_WORDS.get(shot.status, shot.status.capitalize())) if shot.card_type == 'shot' else '-'}</td>
                <td>{escape(shot.camera_direction or '-')}</td>
                <td>{shot.duration or 0}s</td>
                <td>{cast_str}</td>
                <td>{locations_str}</td>
                <td>{props_str}</td>
            </tr>
            """)

        return f"""
        <div class="shot-list">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h4>Shot List: {escape(storyboard_title)}</h4>
                <span class="badge bg-primary">{len(shot_list)} shots | {total_duration}s total</span>
            </div>
            <table class="table table-striped table-hover">
                <thead class="table-dark">
                    <tr>
                        <th>#</th>
                        <th>Type</th>
                        <th>Title</th>
                        <th>Status</th>
                        <th>Camera</th>
                        <th>Duration</th>
                        <th>Cast</th>
                        <th>Locations</th>
                        <th>Props</th>
                    </tr>
                </thead>
                <tbody>
                    {''.join(rows)}
                </tbody>
            </table>
        </div>
        """

    def to_csv(self) -> str:
        """Generate shot list as CSV."""
        shot_list = self.generate()

        output = io.StringIO()
        writer = csv.writer(output)

        # Header row
        writer.writerow(['#', 'Type', 'Title', 'Status', 'Description', 'Camera', 'Duration (s)', 'Cast', 'Locations', 'Props'])

        # Data rows
        for i, shot in enumerate(shot_list):
            cast_str = "; ".join(shot.cast) if shot.cast else ""
            locations_str = "; ".join(shot.locations) if shot.locations else ""
            props_str = "; ".join(f"{p['name']} (x{p['quantity']})" for p in shot.props) if shot.props else ""

            writer.writerow([
                i + 1,
                shot.card_type.upper(),
                shot.title,
                shot.status if shot.card_type == "shot" else "",
                shot.description or "",
                shot.camera_direction or "",
                shot.duration or 0,
                cast_str,
                locations_str,
                props_str
            ])

        return output.getvalue()


class CallSheetGenerator:
    """Generates call sheets from storyboard data."""

    def __init__(self, db: Session, storyboard_id: int):
        self.db = db
        self.storyboard_id = storyboard_id

    def _extract_mentions(self, text: str) -> Set[str]:
        """Extract @character mentions from text."""
        if not text:
            return set()
        mentions = re.findall(r'@(\w+)', text)
        return set(m.lower() for m in mentions)

    def generate(self) -> List[CallSheetEntry]:
        """Generate call sheet entries for all characters in storyboard."""
        # First, get all characters for this storyboard
        all_characters = self.db.query(Character).filter(
            Character.storyboard_id == self.storyboard_id
        ).all()

        # Build lookup by lowercase name -> character id
        char_name_to_id = {c.name.lower(): c.id for c in all_characters}

        # Initialize all characters
        character_scenes: Dict[int, CallSheetEntry] = {}
        for character in all_characters:
            # Get actor for this character in this storyboard
            char_actor = self.db.query(CharacterActor).filter(
                CharacterActor.character_id == character.id,
                CharacterActor.storyboard_id == self.storyboard_id
            ).options(joinedload(CharacterActor.actor)).first()

            actor_name = None
            actor_id = None
            actor_contact = None
            if char_actor and char_actor.actor:
                actor_id = char_actor.actor.id
                actor_name = char_actor.actor.name
                actor_contact = char_actor.actor.contact_info

            character_scenes[character.id] = CallSheetEntry(
                character_id=character.id,
                character_name=character.name,
                actor_id=actor_id,
                actor_name=actor_name,
                actor_contact=actor_contact,
                scenes=[],
                total_duration=0
            )

        # Get all cards to scan for @mentions
        cards = ordered_cards(self.db, self.storyboard_id)

        # Track which scenes each character appears in (to avoid duplicates)
        char_card_tracker: Dict[int, Set[int]] = {c.id: set() for c in all_characters}

        # Scan cards for @mentions
        for card in cards:
            mentions = self._extract_mentions(card.markdown_content)
            for mention in mentions:
                if mention in char_name_to_id:
                    char_id = char_name_to_id[mention]
                    if card.id not in char_card_tracker[char_id]:
                        char_card_tracker[char_id].add(card.id)
                        character_scenes[char_id].scenes.append({
                            "card_id": card.id,
                            "position": card.position,
                            "title": card.title,
                            "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                            "duration": card.duration or 0,
                            "camera_direction": card.camera_direction
                        })
                        character_scenes[char_id].total_duration += card.duration or 0

        # Also process CardCast assignments (for characters assigned via API)
        card_cast_entries = self.db.query(CardCast).join(Card).filter(
            Card.storyboard_id == self.storyboard_id
        ).options(
            joinedload(CardCast.character),
            joinedload(CardCast.card)
        ).all()

        for entry in card_cast_entries:
            char_id = entry.character_id
            card = entry.card

            # If character wasn't in storyboard characters, add them
            if char_id not in character_scenes:
                character = entry.character
                character_scenes[char_id] = CallSheetEntry(
                    character_id=char_id,
                    character_name=character.name if character else "Unknown",
                    actor_id=None,
                    actor_name=None,
                    actor_contact=None,
                    scenes=[],
                    total_duration=0
                )
                char_card_tracker[char_id] = set()

            # Add scene if not already added via @mention
            if card.id not in char_card_tracker.get(char_id, set()):
                if char_id in char_card_tracker:
                    char_card_tracker[char_id].add(card.id)
                character_scenes[char_id].scenes.append({
                    "card_id": card.id,
                    "position": card.position,
                    "title": card.title,
                    "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                    "duration": card.duration or 0,
                    "camera_direction": card.camera_direction
                })
                character_scenes[char_id].total_duration += card.duration or 0

        # Sort scenes within each character in story order
        order = story_index(self.db, self.storyboard_id)
        for entry in character_scenes.values():
            entry.scenes.sort(key=lambda x: order[x["card_id"]])

        # Return sorted by character name
        return sorted(character_scenes.values(), key=lambda x: x.character_name)

    def to_dict(self) -> Dict[str, Any]:
        """Generate call sheet as dictionary for JSON export."""
        entries = self.generate()
        return {
            "storyboard_id": self.storyboard_id,
            "generated_at": datetime.now().isoformat(),
            "total_cast": len(entries),
            "cast": [
                {
                    "character_id": entry.character_id,
                    "character": entry.character_name,
                    "actor_id": entry.actor_id,
                    "actor": entry.actor_name,
                    "contact": entry.actor_contact,
                    "scene_count": len(entry.scenes),
                    "total_duration": entry.total_duration,
                    "scenes": entry.scenes
                }
                for entry in entries
            ]
        }

    def to_html(self, storyboard_title: str = "Storyboard") -> str:
        """Generate call sheet as HTML table grouped by character."""
        entries = self.generate()

        # Build table rows grouped by character
        rows = []
        for entry in entries:
            if not entry.scenes:
                continue

            # Character header row
            actor_info = f" ({escape(entry.actor_name)})" if entry.actor_name else ""
            contact_info = f" - {escape(entry.actor_contact)}" if entry.actor_contact else ""

            rows.append(f"""
            <tr class="table-primary">
                <td colspan="5">
                    <strong>{escape(entry.character_name or '')}</strong>{actor_info}
                    <small class="text-muted">{contact_info}</small>
                    <span class="badge bg-secondary float-end">{len(entry.scenes)} shots | {entry.total_duration}s</span>
                </td>
            </tr>
            """)

            # Scene rows for this character
            for scene in entry.scenes:
                rows.append(f"""
                <tr>
                    <td class="ps-4">#{scene['position']}</td>
                    <td><span class="badge bg-secondary">{scene['card_type'].upper()}</span></td>
                    <td>{escape(scene['title'] or '')}</td>
                    <td>{escape(scene['camera_direction'] or '-')}</td>
                    <td>{scene['duration']}s</td>
                </tr>
                """)

        total_duration = sum(e.total_duration for e in entries)

        return f"""
        <div class="call-sheet">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h4>Call Sheet: {escape(storyboard_title)}</h4>
                <span class="badge bg-primary">{len(entries)} cast | {total_duration}s total</span>
            </div>
            <table class="table table-striped table-hover">
                <thead class="table-dark">
                    <tr>
                        <th>#</th>
                        <th>Type</th>
                        <th>Scene</th>
                        <th>Camera</th>
                        <th>Duration</th>
                    </tr>
                </thead>
                <tbody>
                    {''.join(rows) if rows else '<tr><td colspan="5" class="text-center text-muted">No cast members found</td></tr>'}
                </tbody>
            </table>
        </div>
        """

    def to_csv(self) -> str:
        """Generate call sheet as CSV."""
        entries = self.generate()

        output = io.StringIO()
        writer = csv.writer(output)

        # Header row
        writer.writerow(['Character', 'Actor', 'Contact', 'Scene Count', 'Total Duration (s)', 'Scenes'])

        # Data rows
        for entry in entries:
            scenes_str = "; ".join(f"#{s['position'] + 1}: {s['title']}" for s in entry.scenes)

            writer.writerow([
                entry.character_name,
                entry.actor_name or "",
                entry.actor_contact or "",
                len(entry.scenes),
                entry.total_duration,
                scenes_str
            ])

        return output.getvalue()


class PropsListGenerator:
    """Generates props lists from storyboard data."""

    def __init__(self, db: Session, storyboard_id: int):
        self.db = db
        self.storyboard_id = storyboard_id

    def generate(self) -> List[PropsListItem]:
        """Generate props list from storyboard cards."""
        # Get all props assigned to cards in this storyboard
        card_prop_entries = self.db.query(CardProp).join(Card).filter(
            Card.storyboard_id == self.storyboard_id
        ).options(
            joinedload(CardProp.prop),
            joinedload(CardProp.card)
        ).all()

        # Group by prop
        prop_scenes: Dict[Any, PropsListItem] = {}

        for entry in card_prop_entries:
            prop_id = entry.prop_id
            prop = entry.prop
            card = entry.card

            if prop_id not in prop_scenes:
                prop_scenes[prop_id] = PropsListItem(
                    prop_id=prop_id,
                    prop_name=prop.name if prop else "Unknown",
                    prop_description=prop.description if prop else None,
                    scenes=[],
                    total_quantity=0
                )

            # Add scene info
            prop_scenes[prop_id].scenes.append({
                "card_id": card.id,
                "position": card.position,
                "title": card.title,
                "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                "quantity": entry.quantity
            })
            prop_scenes[prop_id].total_quantity += entry.quantity

        self._add_script_props(prop_scenes)

        # Sort scenes within each prop in story order
        order = story_index(self.db, self.storyboard_id)
        for item in prop_scenes.values():
            item.scenes.sort(key=lambda x: order[x["card_id"]])

        # Return sorted by prop name
        return sorted(prop_scenes.values(), key=lambda x: x.prop_name.lower())

    def _add_script_props(self, prop_scenes: Dict[Any, PropsListItem]) -> None:
        """Props named in the script (`// Prop:` lines), joined by name to any assigned ones."""
        by_name = {item.prop_name.lower(): item for item in prop_scenes.values()}
        cards = ordered_cards(self.db, self.storyboard_id)
        for card in cards:
            for prop in props_in(card.markdown_content):
                item = by_name.get(prop.name.lower())
                if item is None:
                    item = PropsListItem(prop_id=None, prop_name=prop.name, scenes=[], total_quantity=0)
                    by_name[prop.name.lower()] = item
                    prop_scenes[f"script:{prop.name.lower()}"] = item
                if any(scene["card_id"] == card.id for scene in item.scenes):
                    continue
                item.scenes.append({
                    "card_id": card.id,
                    "position": card.position,
                    "title": card.title,
                    "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                    "quantity": prop.quantity
                })
                item.total_quantity += prop.quantity

    def to_dict(self) -> Dict[str, Any]:
        """Generate props list as dictionary for JSON export."""
        items = self.generate()
        return {
            "storyboard_id": self.storyboard_id,
            "generated_at": datetime.now().isoformat(),
            "total_props": len(items),
            "props": [
                {
                    "prop_id": item.prop_id,
                    "name": item.prop_name,
                    "description": item.prop_description,
                    "total_quantity": item.total_quantity,
                    "scene_count": len(item.scenes),
                    "scenes": item.scenes
                }
                for item in items
            ]
        }

    def to_html(self, storyboard_title: str = "Storyboard") -> str:
        """Generate props list as HTML table."""
        items = self.generate()
        total_quantity = sum(item.total_quantity for item in items)

        rows = []
        for item in items:
            scenes_str = ", ".join(f"#{s['position'] + 1}" for s in item.scenes)

            rows.append(f"""
            <tr>
                <td><strong>{escape(item.prop_name or '')}</strong></td>
                <td>{escape(item.prop_description or '-')}</td>
                <td class="text-center">{item.total_quantity}</td>
                <td>{len(item.scenes)}</td>
                <td><small>{scenes_str}</small></td>
            </tr>
            """)

        return f"""
        <div class="props-list">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h4>Props List: {escape(storyboard_title)}</h4>
                <span class="badge bg-primary">{len(items)} props | {total_quantity} total items</span>
            </div>
            <table class="table table-striped table-hover">
                <thead class="table-dark">
                    <tr>
                        <th>Prop</th>
                        <th>Description</th>
                        <th class="text-center">Qty</th>
                        <th>Scenes</th>
                        <th>Scene Numbers</th>
                    </tr>
                </thead>
                <tbody>
                    {''.join(rows) if rows else '<tr><td colspan="5" class="text-center text-muted">No props yet. Add them in Edit shot, or type <code>// Prop: name</code> inside a shot.</td></tr>'}
                </tbody>
            </table>
        </div>
        """

    def to_csv(self) -> str:
        """Generate props list as CSV."""
        items = self.generate()

        output = io.StringIO()
        writer = csv.writer(output)

        # Header row
        writer.writerow(['Prop', 'Description', 'Total Quantity', 'Scene Count', 'Scenes'])

        # Data rows
        for item in items:
            scenes_str = "; ".join(f"#{s['position'] + 1}: {s['title']}" for s in item.scenes)

            writer.writerow([
                item.prop_name,
                item.prop_description or "",
                item.total_quantity,
                len(item.scenes),
                scenes_str
            ])

        return output.getvalue()


class LocationsListGenerator:
    """Generates locations list from storyboard data."""

    def __init__(self, db: Session, storyboard_id: int):
        self.db = db
        self.storyboard_id = storyboard_id

    def _extract_location_from_title(self, title: str) -> Optional[Dict[str, str]]:
        """Extract location from scene heading (INT./EXT. LOCATION - TIME)."""
        if not title:
            return None

        # Match patterns like "INT. LOCATION - TIME" or "EXT. LOCATION - TIME"
        pattern = r'^(?:###\s*)?(INT\.?/EXT\.?|EXT\.?/INT\.?|INT\.?|EXT\.?|I/E\.?)\s+(.+?)(?:\s+-\s+.+)?$'
        match = re.match(pattern, title.strip(), re.IGNORECASE)

        if match:
            int_ext = match.group(1).upper()
            location_name = match.group(2).strip()

            # Determine interior/exterior
            if 'INT' in int_ext and 'EXT' in int_ext:
                location_type = "Int/Ext"
            elif 'INT' in int_ext or int_ext.startswith('I/'):
                location_type = "Interior"
            else:
                location_type = "Exterior"

            return {
                "name": location_name,
                "type": location_type,
                "full_name": f"{location_name} ({location_type})"
            }

        return None

    def generate(self) -> List[Dict[str, Any]]:
        """Generate locations list from storyboard cards."""
        # Use string keys for locations parsed from titles
        location_scenes: Dict[str, Dict[str, Any]] = {}

        # Get all cards to scan for INT./EXT. locations in titles
        cards = ordered_cards(self.db, self.storyboard_id)

        # Extract locations from card titles
        for card in cards:
            loc_info = self._extract_location_from_title(card.title)
            if loc_info:
                loc_key = loc_info["name"].lower()

                if loc_key not in location_scenes:
                    location_scenes[loc_key] = {
                        "location_id": None,
                        "name": loc_info["full_name"],
                        "address": None,
                        "description": f"Extracted from scene heading ({loc_info['type']})",
                        "notes": None,
                        "scenes": [],
                        "total_duration": 0
                    }

                location_scenes[loc_key]["scenes"].append({
                    "card_id": card.id,
                    "position": card.position,
                    "title": card.title,
                    "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                    "duration": card.duration or 0
                })
                location_scenes[loc_key]["total_duration"] += card.duration or 0

        # Also get explicitly assigned locations from CardLocation
        card_loc_entries = self.db.query(CardLocation).join(Card).filter(
            Card.storyboard_id == self.storyboard_id
        ).options(
            joinedload(CardLocation.location),
            joinedload(CardLocation.card)
        ).all()

        for entry in card_loc_entries:
            location = entry.location
            card = entry.card
            loc_key = f"db_{entry.location_id}"  # Use different key for DB locations

            if loc_key not in location_scenes:
                location_scenes[loc_key] = {
                    "location_id": entry.location_id,
                    "name": location.name if location else "Unknown",
                    "address": location.address if location else None,
                    "description": location.description if location else None,
                    "notes": location.notes if location else None,
                    "scenes": [],
                    "total_duration": 0
                }

            location_scenes[loc_key]["scenes"].append({
                "card_id": card.id,
                "position": card.position,
                "title": card.title,
                "card_type": card.card_type.value if hasattr(card.card_type, 'value') else str(card.card_type),
                "duration": card.duration or 0
            })
            location_scenes[loc_key]["total_duration"] += card.duration or 0

        # Sort scenes within each location in story order
        order = story_index(self.db, self.storyboard_id)
        for item in location_scenes.values():
            item["scenes"].sort(key=lambda x: order[x["card_id"]])

        # Return sorted by location name
        return sorted(location_scenes.values(), key=lambda x: x["name"])

    def to_dict(self) -> Dict[str, Any]:
        """Generate locations list as dictionary for JSON export."""
        items = self.generate()
        return {
            "storyboard_id": self.storyboard_id,
            "generated_at": datetime.now().isoformat(),
            "total_locations": len(items),
            "locations": items
        }

    def to_html(self, storyboard_title: str = "Storyboard") -> str:
        """Generate locations list as HTML table."""
        items = self.generate()
        total_duration = sum(item["total_duration"] for item in items)

        rows = []
        for item in items:
            scenes_str = ", ".join(f"#{s['position'] + 1}" for s in item["scenes"])

            rows.append(f"""
            <tr>
                <td><strong>{escape(item["name"] or "")}</strong></td>
                <td>{escape(item["address"] or '-')}</td>
                <td class="text-center">{len(item["scenes"])}</td>
                <td class="text-center">{item["total_duration"]}s</td>
                <td><small>{scenes_str}</small></td>
            </tr>
            """)

        return f"""
        <div class="locations-list">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h4>Locations: {escape(storyboard_title)}</h4>
                <span class="badge bg-success">{len(items)} locations | {total_duration}s total</span>
            </div>
            <table class="table table-striped table-hover">
                <thead class="table-dark">
                    <tr>
                        <th>Location</th>
                        <th>Address</th>
                        <th class="text-center">Scenes</th>
                        <th class="text-center">Duration</th>
                        <th>Scene Numbers</th>
                    </tr>
                </thead>
                <tbody>
                    {''.join(rows) if rows else '<tr><td colspan="5" class="text-center text-muted">No locations found</td></tr>'}
                </tbody>
            </table>
        </div>
        """

    def to_csv(self) -> str:
        """Generate locations list as CSV."""
        items = self.generate()

        output = io.StringIO()
        writer = csv.writer(output)

        # Header row
        writer.writerow(['Location', 'Address', 'Description', 'Scene Count', 'Total Duration (s)', 'Scenes'])

        # Data rows
        for item in items:
            scenes_str = "; ".join(f"#{s['position'] + 1}: {s['title']}" for s in item["scenes"])

            writer.writerow([
                item["name"],
                item["address"] or "",
                item["description"] or "",
                len(item["scenes"]),
                item["total_duration"],
                scenes_str
            ])

        return output.getvalue()
