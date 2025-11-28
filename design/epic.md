# FilmColab Epics

FilmColab is an online tool for collaborative filmmaking. it helps layout ideas, scripts, storyboards, shot lists, call sheets and production schedules.

The Storyboard is the main focus of FilmColab, and where all the work takes place.

Storyboards are made up of cards that represent scenes or shots in a film.

Each card can contain a script (markdown content), images, dialogue, camera directions, duration, and other relevant information.

Filmcolab can take a markdown script written with md2script and convert it into a storyboard with cards for each scene and shot.

To make the storyboard more visual, placeholder images can be added to each card, made from simple grey outlines (simliar to how the final cut pro placeholder generator works).

FilmColab is designed to be collaborative, so multiple users can work on the same storyboard at the same time, adding and editing cards as needed (this is achievd through rest api calls and javascript front end). The backend API holds the truth and state of the storyboard.

Cards should have a reading and writing mode, where in the writing mode the markdown is unrendered for easy editing, and in reading mode the markdown is rendered to html for easy viewing - characters such as @kev are convered into their Character names and links to their profiles and the actors playing each role.

A web-based storyboarding tool that can output a final cut pro file with placeholder scenes

# Markdown

Markdown based

Similar to how the md2script and noodleplanner projects work, a code editor should be used to write the markdown that makes up the script and storyboard, with front matter for project specific information. This will make it easy to read and write the script, and also easy to parse and convert into a storyboard, and easy to share with others.

Storyboards can be moved around, inserted between existing cards, grouped into scenes, shots etc
Additional information such as cast, objects used, places filmed can produce automatic shot lists, role calls and props list

Link to md2Script for script output to pdf.

The project should enable users to create an account that contains their storyboards, characters, actors, locations, props etc, they can invite others to join their storyboard for collaboration - these people will need to create an account too to access the storyboard.

There should be multiple levels of account, enabling larger storyboards, with a basic free account only allowing a single storyboard with limited cards (100). The Premium account should allow multiple storyboards with more cards (1000) and the Pro account should allow unlimited storyboards and cards. 

Payment for accounts should be handled through stripe or similar service. on a monthly subscription basis.

Invited users can access a storyboard without needing a paid account, but they cannot create their own storyboards unless they upgrade to a paid account.

We need to be able to add different levels of features to different account types in the future, such as advanced collaboration tools, version history, export options etc.

API Endpoints should have a decorator with the plan type required to access that endpoint, so we can easily manage feature access based on account type.

# Deployment

The code should run in an docker container for easy deployment, with the codebase mounted as a volume for easy updates without rebuilding the container every time.

The Markdown code editor should be an optional part of the screen, with a slide out panel or similar, so users can focus on the storyboard cards when needed.

The Markdown code should have syntax highlighting for easy reading and writing.

and example of a storyboard markdown file:

```markdown
// Title: UGREEN DH2300 NAS Review - Black Friday Special
// Duration: 10-12 minutes (~1650 words)
// Target Audience: Homelab enthusiasts, tech reviewers, NAS shoppers
// Host: Kevin (KevsRobots)
// Black Friday Sale: November 20 - December 1, 2024 (20% OFF)
// Hashtags: #UGREENNAS #UGREEN

### INT. STUDIO - DAY

! CLOSE ON

The UGREEN DH2300 NAS sits on the desk, its sleek metal chassis gleaming under studio lights. Green LED indicators pulse rhythmically.

@KEVIN
(enthusiastically)
Here's a question: where is all your data right now? Scattered across different cloud services? Sitting on external drives? What if I told you there's a better way to take control of your digital life?

Kevin picks up the NAS device, showing it to the camera.

@KEVIN
This is the UGREEN DH2300, and it might just be the perfect NAS for your homelab. 

! WIDE SHOT

Kevin sets the device down and moves closer to the camera.

@KEVIN
Ahoy there Makers, my name is Kevin, and today we're diving deep into this two-bay NAS system. We'll unbox it, test its performance, and see if it's worth your hard-earned money.

>> CUT TO:

### INT. STUDIO - CONTINUOUS

// B-roll: Product packaging, close-ups of box branding

```

# Cards and Editor in realtime sync
The storyboard cards should be editable in real-time, with changes reflected immediately across all users' views. This will allow for collaborative editing and discussion of each card's content.

Users should be able to create cards, edit their content, and rearrange them within the storyboard. The cards should support markdown text formatting, and links to characters or actors.

Comments and discussions on each card should be possible, allowing users to provide feedback or ask questions about specific parts of the storyboard.


# Markdown Syntax Guide
below is the style guide:
```markdown
# Markdown Syntax Guide
## Scene Headings

`### INT. LOCATION - DAY` - Scene heading (slugline)
Will be rendered in bold, uppercase

## Action
Plain paragraphs become action text
Separate paragraphs with blank lines

## Dialogue
`@CHARACTER` - Character cue (name will be uppercase)
`(whispering)`- Parenthetical direction
Dialogue lines follow the character cue
End dialogue with a blank line

## Transitions
`>> CUT TO:` - Right-aligned transition
Colon added automatically if missing

## Shot Headings
`! CLOSE ON` - Camera direction or shot description

## Other

`---` - Force page break
`// Comment` - Comments (ignored)
`> Note` - Notes/blockquotes (ignored)
```

# Metadata APIs

FilmColab includes metadata APIs for managing cast, props, and locations associated with storyboard cards.

## Locations API
- `GET/POST /api/locations` - List/create locations for the user
- `GET/PUT/DELETE /api/locations/{id}` - Get/update/delete specific location
- `POST/GET/DELETE /api/storyboards/{id}/cards/{card_id}/locations` - Assign/list/remove locations from cards

## Props API
- `GET/POST /api/props` - List/create props for the user
- `GET/PUT/DELETE /api/props/{id}` - Get/update/delete specific prop
- `POST/GET/DELETE /api/storyboards/{id}/cards/{card_id}/props` - Assign/list/remove props from cards (includes quantity)

## Cast (Card Characters) API
- `POST/GET/DELETE /api/storyboards/{id}/cards/{card_id}/cast` - Assign/list/remove characters from cards

These APIs enable automatic generation of shot lists, call sheets, and props lists based on card assignments.

# Script Rendering

FilmColab integrates with md2script service to render markdown scripts to PDF format.

## Script API Endpoints
- `POST /api/script/render` - Render markdown directly to PDF
- `POST /api/script/storyboards/{id}/render` - Render a storyboard's cards to PDF

The script pane in the storyboard view allows users to:
1. Click "Script" button to toggle the PDF preview pane
2. Click "Render" to convert the current markdown to PDF
3. View the rendered PDF inline in an iframe
4. Download the PDF using the download button

The script renderer supports:
- Configurable font size
- Vector/raster output modes
- Custom title in PDF metadata

## Resources Front Matter

Character details are automatically synced to the markdown editor as a `Resources:` section:

```markdown
// Title: My Script
// Description: A demo script
// Resources:
// @KEVIN, Lead character, "The protagonist"
// @SARAH, Supporting role, "Kevin's assistant"

### INT. SCENE - DAY
...
```

This provides quick reference for characters while editing the script. Character names are normalized to uppercase.

## Locations Front Matter

Location details can be managed in the markdown editor via a `Locations:` section:

```markdown
// Title: My Script
// Locations:
// STUDIO, 123 Main Street
// PARK
// OFFICE, 456 Business Ave

### INT. STUDIO - DAY
...
```

Each location can have an optional address. Locations are synced with the user's location list and can be reused across storyboards.

# Export Features

## Final Cut Pro XML Export

FilmColab can export storyboards to FCPXML (Final Cut Pro XML) format version 1.11 for import into Final Cut Pro.

### Export Structure
Each card becomes a separate clip in the timeline with:
- **Placeholder visual**: Grey background generator as the base clip
- **Caption track**: Native FCP captions containing dialogue/action from markdown content (toggleable in FCP)
- **Header overlay**: Yellow text at top showing card number, type, title, and camera direction
- **Markers**: Each clip boundary is marked for easy navigation
- **Duration**: Clip length matches the card's duration setting

### API Endpoint
`GET /api/export/storyboards/{id}/fcpxml` - Download FCPXML file

### FCPXML Features
- Format: 1920x1080 @ 25fps
- Stereo audio layout @ 48kHz
- Native caption track for script text (ITT format, English)
- Long text automatically split into 2-line caption segments (FCP limit)
- Header overlay with Helvetica font (yellow text on semi-transparent background)
- Captions can be toggled on/off in Final Cut Pro View menu

### Usage in Final Cut Pro
1. Export the FCPXML from FilmColab (downloads as ZIP)
2. Extract the ZIP file (contains `.fcpxml` and `Media/` folder)
3. In Final Cut Pro, choose File > Import > XML
4. Select the extracted `.fcpxml` file
5. The storyboard appears as a new project with gaps and text overlays
6. Optionally: Import images from `Media/` folder and drag onto timeline to replace gaps

## JSON Export

FilmColab also supports JSON export for backup or integration with other tools.

`GET /api/export/storyboards/{id}/json` - Download JSON file

The JSON export includes:
- Storyboard metadata (title, description, timestamps)
- All cards with full details
- Export metadata (format version, exporter info)

# Automatic Lists Generation

FilmColab automatically generates production documents based on card metadata (cast, props, locations assignments).

## Shot List
A comprehensive list of all shots/scenes with:
- Card position, type, and title
- Duration and camera direction
- Cast members in each shot
- Locations and props needed

**API:** `GET /api/lists/storyboards/{id}/shots?format=json|html|csv`

## Call Sheet
Lists all characters/cast members with:
- Character name and assigned actor
- Actor contact information
- All scenes the character appears in
- Total screen time per character

**API:** `GET /api/lists/storyboards/{id}/callsheet?format=json|html|csv`

## Props List
Lists all props needed across the storyboard:
- Prop name and description
- Total quantity needed
- Scenes where each prop appears

**API:** `GET /api/lists/storyboards/{id}/props?format=json|html|csv`

## Locations List
Lists all filming locations:
- Location name and address
- All scenes at each location
- Total shooting time per location

**API:** `GET /api/lists/storyboards/{id}/locations?format=json|html|csv`

## Usage in UI
Access production lists from the storyboard detail view:
1. Click the "Lists" button in the toolbar to open the lists pane
2. Select a list type from the dropdown (Shot List, Call Sheet, Props, Locations)
3. View the formatted list in the slide-out pane
4. Click "CSV" to download the data for use in spreadsheet applications

# Comments

FilmColab includes a comments system for storyboard discussions and collaboration.

## Comments API
- `GET /api/storyboards/{id}/comments` - List all comments on a storyboard (chronological order)
- `POST /api/storyboards/{id}/comments` - Create a new comment
- `GET /api/storyboards/{id}/comments/{comment_id}` - Get a specific comment
- `PUT /api/storyboards/{id}/comments/{comment_id}` - Update a comment (author only)
- `DELETE /api/storyboards/{id}/comments/{comment_id}` - Delete a comment (author only)

## Comment Features
- Comments display username, relative time (e.g., "2 hours ago", "just now"), and content
- Edited comments show "(edited)" indicator
- Only the comment author can edit or delete their own comments
- Comments are ordered chronologically (oldest first)

## Usage in UI
1. Click the "Comments" button in the storyboard toolbar to open the comments pane
2. Click the "+" button to add a new comment
3. Type your comment and click "Post"
4. Hover over your own comments to see edit/delete buttons
5. Comments update in real-time across all connected users

---

# Changelog

## 2025-11-28
### FCPXML Export Enhancement
- **Native Caption Track**: Replaced title text overlays with native Final Cut Pro captions
  - Script/dialogue content now exports to the caption track instead of title overlays
  - Captions can be toggled on/off in FCP via View menu
  - Uses iTT (iTunes Timed Text) format for compatibility
- **2-Line Caption Splitting**: Long script text is automatically split into multiple caption segments
  - FCP captions have a 2-line maximum limit
  - Duration is divided evenly among caption segments
  - Ensures compliance with FCP caption requirements
- Header overlay (card metadata) remains as title overlay at top of screen