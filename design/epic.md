# MarkdownFilm Epics

MarkdownFilm is an online tool for collaborative filmmaking. it helps layout ideas, scripts, storyboards, shot lists, call sheets and production schedules.

The Storyboard is the main focus of MarkdownFilm, and where all the work takes place.

Storyboards are made up of cards that represent scenes or shots in a film.

Each card can contain a script (markdown content), images, dialogue, camera directions, duration, and other relevant information.

MarkdownFilm can take a markdown script written with md2script and convert it into a storyboard with cards for each scene and shot.

To make the storyboard more visual, placeholder images can be added to each card, made from simple grey outlines (simliar to how the final cut pro placeholder generator works).

MarkdownFilm is designed to be collaborative, so multiple users can work on the same storyboard at the same time, adding and editing cards as needed (this is achievd through rest api calls and javascript front end). The backend API holds the truth and state of the storyboard.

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

The compose stack (`app` + `cloudflared`) runs migrations on container start (`scripts/docker-entrypoint.sh` creates an empty database from the models and stamps it, or runs `alembic upgrade head` on an existing one), and runs a single uvicorn worker because the WebSocket rooms for collaboration and the teleprompter remote are held in process memory. See `design/deployment_tasks.md`.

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

## Mini Timeline
**Replaced by the filmstrip (issue #372, below).** What follows is how the
band worked until then; the duration rule still gives a section its time.

The strip above the panes shows each scene as a segment sized by its duration
(the longer of the scene's own duration and its shots' total; 5 s per scene and
3 s per shot when unset). Zoom buttons: fit all to width, zoom in, zoom out and
the readable default (~10 px per second, at least 120 px per scene).

- The timeline redraws after every editor sync, not only after a page load.
- It zooms to fit after a sync that brought in a new script (Issue #34): a
  paste containing a `###` scene heading, the first scenes in an empty
  storyboard, or a scene count that changed by more than one. Ordinary typing
  keeps the current zoom.
- A storyboard whose readable timeline would overflow the strip opens fitted.

## Shot titles above their marker (Issue #324)
A `## Title` line names a shot whether it is written above or below the `!`
line. It is a leading title (`isLeadingShotTitle` in storyboard_detail.js,
`is_leading_shot_title` in script_parser.py) when the next line with text is a
`!` marker and the line with text before it is not; otherwise it titles the
shot it is in, as before. So `! CLOSE\n\n## Hook\n\n! WIDE`, which
`cards_to_markdown` writes for a titled shot with no text, still gives CLOSE
the title. A leading title starts its shot's block in `splitScriptGroups` and
`split_script`, so card actions move, rename and delete it with the shot, and
a rewritten shot keeps its title above the marker. The parser's `headerLine`
for that shot is the title's line.

## Sign up straight into the first project (Issue #320)
- `POST /api/auth/register` returns `RegisterResponse`: the user plus
  `access_token` (`access_token_for`, shared with login). `auth.js` keeps it
  and goes to `pathAfterRegister()`: a safe `?next=`, else `/welcome`.
- `/welcome` (`welcome.html`, `welcome.js`): one field, "What's your next
  video about?", focused; Start writing posts the project and opens
  `/storyboards/{id}?start=1`. Someone with a project is sent to `/storyboards`.
- `?start=1` on the project page (`startWritingIfNew`) puts the cursor at the
  end of the script and drops the parameter.
- Projects page: the New project dialog focuses Title on `shown.bs.modal` and
  goes straight to the new project (the old 500ms delay raced the
  `/storyboards/new` close handler, which sent you back to the list). The plan
  limit notice no longer shows on load; `planIsFull` makes New project show it
  instead of the dialog. Mockup agreed with Kev:
  https://claude.ai/artifact/RQFGT7j2cEuH3hQ7LFdM42 (templates come with #321).

## Script status line and reading speed (Issue #326)
- `users.words_per_minute` (NULL = 150, 60–300 via PUT /api/auth/me, a field
  on Profile). `Storyboard.words_per_minute` is the owner's, sent with the
  project; every timing in a project uses it so collaborators agree:
  `calculate_duration(text, wpm)`, `parse_editor_cards/scenes(..., wpm)`,
  `split_script` and `merge_cards_into_script` (signatures include duration)
  on the server, and `readingWordsPerMinute` in `script_stats.js` behind
  `calculateDuration` in the editor. Stored card durations change at the next
  script save.
- `script_stats.js`: words (as `calculateDuration` counts them), total shot
  time against `target_seconds`, the shot under the caret or the selection,
  and the save state (`setScriptSaveState`: saved, saving, retrying, unsaved,
  offline). A failed save retries after 5s, 10s and 20s, then waits for the
  next edit; `online` saves at once. Below 768px only time and save state show.

## Script templates (Issue #321)
- FilmColab's templates are markdown files in `app/script_templates/`
  (tutorial, build, review, short, livestream), listed with their video fields
  in `app/services/script_templates.BUILT_IN`. Top-of-file comments have no
  colon, so they are never read as `// Key: value` front matter.
- A person's own: table `script_templates` (migration c7f3a9e5b2d4), saved by
  `POST /api/templates {storyboard_id, name}` (editors and owners, at most 20,
  not from an empty script) from the stored script without its `// Title:`
  line. Keys are `mine-<id>`; `DELETE /api/templates/{id}`.
- `POST /api/storyboards` takes `template`: the project gets
  `// Title: <title>` plus the template's script through `write_script`, so
  cards exist before it opens, and the template's format, hook style and target
  fill the fields the request did not send. An unknown or someone else's key is
  404 and makes no project.
- UI: `partials/template_choice.html` + `script_templates.js` on the welcome
  page and in New project (radio cards, blank first); **Save as a template** is
  in the Edit project dialog, beside the project's other details.


## Automatic Shot Markers (Issue #35)
Every scene's content belongs to a shot declared with `!`. When a `###` scene
heading is followed by content (dialogue, action, notes) with no `!` line, the
editor inserts `! SHOT` directly after the heading, with a blank line either
side. `! SHOT` is what the editor writes for a shot with no camera direction,
so regenerating the markdown from the cards gives the same text.

- On paste the markers are added to the pasted text before it lands, as one
  edit that a single undo removes.
- While typing, the markers are added when the editor syncs (after a 1 s
  pause), keeping the caret on the same character.
- Headings followed by `!`, `##`, `---`, another heading or nothing are left
  alone. Blank lines and `//` comments are skipped when deciding, but the
  marker goes before the comments so the shot owns them.
- Text that no shot is open for also gets `! SHOT` on its line before it when
  the editor saves (issue #323): text above the first heading (below the
  front matter), after a `---` separator, or after a scene's `##` title.
  Pasted text is only checked for its own scene headings, since it lands
  inside the script. The server's `insert_missing_shot_markers` does the same,
  so plainly written scripts give an "Untitled Scene" with one shot.

## Plainly written scripts (Issue #323)
A script with words but no `###` scene heading shows "This text isn't in a
scene yet." in the status bar instead of the counts. When it has `#` headings
(or `##` ones and no `#`), a "Make scenes from headings" button
(`makeScenesFromHeadings` in `script_headings.js`) turns each into a `###`
scene and each paragraph under it into a `! SHOT`; a list stays in the shot
above it, a section that already has a `!` line is left as written, and the
`! SHOT` added above a heading is taken out. It is one edit that Undo takes
back. The teleprompter reads a script with no `@` character cues anywhere as
plain text, one block per paragraph, skipping headings, markers, comments,
lists and lines in brackets; scripts with cues still show only dialogue.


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

MarkdownFilm includes metadata APIs for managing cast, props, and locations associated with storyboard cards.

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

Scripts are rendered to PDF in the app (Issue #81), so the Script tab works
offline and in a self-hosted container:

- `app/services/script_parser.py` parses md2script markdown into front matter
  (`// Key: value` lines at the top, plus `// Resources:` entries) and a list
  of elements: scene heading, shot title (`##`, storyboard only), shot (`!`),
  character (`@`), parenthetical, dialogue, transition (`>>`) and action.
  `//` comments elsewhere are dropped. The MCP server reuses this parser.
- `app/services/script_renderer.py` lays the elements out with reportlab in
  screenplay format on A4: Courier at the requested size (8-18pt, default 12),
  1.5" left margin, dialogue at 2.5", parentheticals at 3.1", cues at 3.7",
  transitions right-aligned. A title page comes from the front matter; script
  pages are numbered from the second. Speeches that cross a page break get
  `(MORE)` and `NAME (CONT'D)`; scene headings and shots are not left alone at
  the foot of a page. Rendering runs in a worker thread.
- `MD2SCRIPT_URL` (empty by default) sends renders to a hosted md2script
  converter instead; the hard-coded URL is gone.
- `POST /api/script/storyboards/{id}/render` now builds the script from the
  scene hierarchy (scenes in order, each followed by its shots, with the
  shot's camera direction as its `!` line).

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
- Custom title in PDF metadata
- `use_vector` is accepted for compatibility; local PDFs are always vector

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

MarkdownFilm can export storyboards to FCPXML (Final Cut Pro XML) format version 1.11 for import into Final Cut Pro.

### Export Structure
Each card becomes a separate clip in the timeline with:
- **Placeholder visual**: Grey background generator as the base clip
- **Caption track**: Native FCP captions containing dialogue/action from markdown content (toggleable in FCP)
- **Header overlay**: Yellow text at top showing card number, type, title, and camera direction
- **Markers**: Each clip boundary is marked for easy navigation
- **Duration**: Clip length matches the card's duration setting (5s when it has none)

Scenes and shots come in story order (`ordered_cards`, #58). Note cards are left
off the timeline, the timeline offsets and the drag clips; a scene's note cards
are added to its clip note as `Note card: title: text` (#141). The `library`
element has no `location`, so Final Cut imports into the library you pick
rather than a path on one Mac. `tests/test_fcpxml_generator.py` checks order,
timing and structure (gap children in DTD order, resource references, no
control characters); Apple's DTD isn't shipped, so it isn't validated against.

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
1. Export the FCPXML from MarkdownFilm (downloads as ZIP)
2. Extract the ZIP file (contains `.fcpxml` and `Media/` folder)
3. In Final Cut Pro, choose File > Import > XML
4. Select the extracted `.fcpxml` file
5. The storyboard appears as a new project with gaps and text overlays
6. Optionally: Import images from `Media/` folder and drag onto timeline to replace gaps

### FilmColab panel in Final Cut Pro

`fcp-extension/` holds a Final Cut Pro workflow extension (a Mac app carrying a
`.appex`). Window > Extensions > FilmColab opens a SwiftUI panel that logs in
with a server address and an `fc_` API token (kept in the keychain), lists the
user's projects and shows the chosen project's scenes and shots with frame,
timeline position, length, camera direction and script. It uses the existing
`/api/auth/me`, `/api/storyboards`, `cards/hierarchy` and card `thumbnail`
endpoints. Shots without a length count as 3s, like the storyboard page (the
FCPXML export currently uses 5s; #141 should line these up before the playhead
work in #151). Build steps: `fcp-extension/README.md`.

Dragging (#150) uses `GET /api/export/storyboards/{id}/fcpxml/cards/{card_id}`
(a scene's shots or one shot as a compound `ref-clip`, shots without a length
3s) and `.../fcpxml/project` (the full export as one document). Following the
playhead (#151) uses `.../fcpxml/timeline`, the full export's own offsets, and
only when the open Final Cut project has the storyboard's name.

The panel's project view has tabs: Shots, Script and Teleprompter (epic #337).
Script and Teleprompter host the companion and teleprompter pages in a
`WKWebView`, signed in with the panel's API token passed as `#token=fc_…`;
`app.js` keeps a token passed this way in memory only. Pair a phone draws the
pairing QR code natively from the pairing endpoint's `absolute_url`.

## JSON Export

MarkdownFilm also supports JSON export for backup or integration with other tools.

`GET /api/export/storyboards/{id}/json` - Download JSON file

The JSON export includes:
- Storyboard metadata (title, description, timestamps)
- All cards with full details
- Export metadata (format version, exporter info)

# Automatic Lists Generation

MarkdownFilm automatically generates production documents based on card metadata (cast, props, locations assignments).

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

Comments work like Markdown Studio's: each thread is pinned to a passage of the
script (a selection, a word or a line) and the passage is highlighted in the
markdown editor. A comment with no pin is on the whole storyboard.

## Comments API
- `GET /api/storyboards/{id}/comments` - List the threads, each with its `replies`
- `POST /api/storyboards/{id}/comments` - Start a thread (`content`, and optionally `anchor_from`, `anchor_to`, `quote`), or reply to one (`content`, `parent_id`)
- `GET /api/storyboards/{id}/comments/{comment_id}` - Get a specific comment
- `PUT /api/storyboards/{id}/comments/{comment_id}` - Update a comment (author only)
- `DELETE /api/storyboards/{id}/comments/{comment_id}` - Delete a comment (author only); deleting a thread deletes its replies
- `POST /api/storyboards/{id}/comments/{comment_id}/resolve` and `/reopen` - Resolve or reopen a thread
- `PUT /api/storyboards/{id}/comments/anchors` - Save where threads' passages are now (`{"anchors": [{"id", "anchor_from", "anchor_to"}]}`)

Anyone who can open the storyboard can comment, reply, resolve and move pins;
only a comment's author can edit or delete it.

## How pins work
- A pin is stored as character offsets into the editor's markdown
  (`anchor_from`, `anchor_to`) plus the text that was there (`quote`).
- While the page is open, pins follow edits: each change to the editor is
  diffed against the previous text (line by line, then character by character)
  and the pinned ranges are moved through it. Typing just outside a passage
  doesn't widen it.
- When you edit the script, the new positions are saved after a short pause
  (`PUT .../comments/anchors`). Changes that arrive from the cards or other
  collaborators move pins on screen but aren't saved by that page, so a script
  that is briefly empty while reloading can't wipe them.
- On load a pin is found at its saved offsets, or else at the copy of the quote
  nearest to them. If the text there has changed the thread shows **edited**;
  if the passage was deleted it shows **removed** and has no highlight.
- Moving a pin or resolving a thread doesn't mark the comment as edited.
- The pure logic lives in `app/static/js/comment_pins.js`; the page wiring is
  the Comments section of `storyboard_detail.js`.

## Usage in UI
1. Put the cursor on a word or line in the markdown editor, or select some text
2. Open the Comments tab: the box shows what the comment is pinned to; with a
   cursor, pick **Word** or **Line**
3. Type the comment and press Enter (Shift+Enter for a new line)
4. Commented text is highlighted in the editor; clicking it opens its thread,
   and clicking a thread's quote selects the passage in the script
5. Reply, resolve or reopen threads in the list, which follows script order;
   **Show resolved** brings resolved threads back

# Email Verification

MarkdownFilm requires users to verify their email addresses to complete account setup and access all features.

## How It Works
1. When a user registers, a verification email is sent automatically (if email is configured)
2. The email contains a unique verification link valid for 30 days
3. Clicking the link marks the user's email as verified
4. Users can request a new verification email if needed

## API Endpoints

### Verify Email
`GET /api/auth/verify-email?token={token}` - Verify email using token from email link

**Response:**
- `200 OK` - Email verified successfully
- `400 Bad Request` - Invalid, expired, or already used token

### Resend Verification Email
`POST /api/auth/resend-verification` - Resend verification email (requires authentication)

**Response:**
- `200 OK` - Verification email sent
- `400 Bad Request` - Email already verified
- `503 Service Unavailable` - Email service not configured

## Web Interface
- `/verify-email?token={token}` - Verification page that processes the token
- Shows loading, success, or error states
- Provides option to request a new verification link

## Configuration
The following environment variables configure email:
- `MAIL_USERNAME` - SMTP username
- `MAIL_PASSWORD` - SMTP password
- `MAIL_FROM` - Sender email address (default: no-reply@markdownfilm.kevs.wtf)
- `MAIL_PORT` - SMTP port (default: 587)
- `MAIL_SERVER` - SMTP server (default: smtp.office365.com)
- `MAIL_FROM_NAME` - Sender display name (default: MarkdownFilm)
- `MAIL_STARTTLS` - Use STARTTLS (default: true)
- `MAIL_SSL_TLS` - Use SSL/TLS (default: false)
- `EMAIL_VERIFICATION_EXPIRE_DAYS` - Token expiration in days (default: 30)
- `APP_BASE_URL` - Application URL for verification links

## Database
A new `email_verification_tokens` table stores tokens:
- `id` - Primary key
- `user_id` - Foreign key to users table
- `token` - Unique secure random token (64 chars)
- `created_at` - When token was created
- `expires_at` - When token expires
- `used_at` - When token was used (null if unused)

# Hierarchical Scene/Shot Model

MarkdownFilm uses a hierarchical data model where **scenes contain shots**, providing a clear structure for storyboards.

## Data Model
- **Scene cards**: Top-level cards with `card_type=scene` and `parent_card_id=NULL`
- **Shot cards**: Child cards with `card_type=shot` and `parent_card_id` pointing to their parent scene
  - A shot card shows its title once; the footer (`.shot-card-meta`) shows only
    the duration (issue #77). A shot with no duration shows the timeline's
    `DEFAULT_SHOT_SECONDS` in muted italics, so the card and timeline agree.
- **Note cards**: Can be at scene or shot level

## Swimlane UI
The storyboard view presents scenes as horizontal swimlanes:
- Each scene displays as a collapsible lane with its shots flowing horizontally within
- Scenes can be reordered by dragging the scene header
- Shots can be reordered within a scene or moved between scenes via drag-and-drop
- Add scene/shot buttons for quick creation

## Lazy Migration
When loading a storyboard for the first time after the hierarchy feature is enabled:
1. Existing cards with `###` in the title or content are detected as scenes
2. Cards with `INT.`/`EXT.` prefixes in content are also detected as scenes
3. Shots following scenes are automatically assigned as children
4. Orphan shots (shots without a scene) get an "Untitled Scene" created for them

## Story order (issue #58)
`Card.position` counts scenes among scenes and shots within their scene, so it
can't order a whole storyboard. `app/services/card_order.py::ordered_cards`
runs the lazy migration, then returns each scene followed by its shots and
notes in position order; cards without a scene go last. The FCPXML export,
its timeline offsets (`export_starts`), the JSON export, the shot list, call
sheet, props and locations lists and `GET /api/storyboards/{id}/cards` all use
it. The script PDF already reads the hierarchy through `get_hierarchical_cards`.

## API Endpoints

### Get Hierarchical Cards
`GET /api/storyboards/{id}/cards/hierarchy` - Returns cards in hierarchical structure

**Response:**
```json
{
  "scenes": [
    {
      "id": 1,
      "title": "INT. LIVING ROOM - DAY",
      "card_type": "scene",
      "shots": [
        {"id": 2, "title": "WIDE SHOT", "card_type": "shot"},
        {"id": 3, "title": "CLOSE UP", "card_type": "shot"}
      ]
    }
  ],
  "total_scenes": 1,
  "total_shots": 2
}
```

### Move Shot Between Scenes
`POST /api/storyboards/{id}/cards/{shot_id}/move` - Move a shot to a different scene

**Request:**
```json
{
  "new_parent_card_id": 5,
  "new_position": 2
}
```

### Reorder Scenes
`PUT /api/storyboards/{id}/scenes/reorder` - Reorder scenes in the storyboard

**Request:**
```json
{
  "scene_order": [3, 1, 2]
}
```

## Card Positions (Issue #59)
A card's `position` is **scene-scoped**, never a count across the whole storyboard:
- Scenes are numbered 1..N among the storyboard's scenes.
- A scene's shots and notes are numbered 1..N among the cards with that
  `parent_card_id` (a note under a shot is numbered among that shot's notes;
  top-level notes and orphan shots form one group with no parent).

Every write keeps every group 1..N with no gaps or ties. The helpers in
`app/services/scene_migration.py` do it: `place_among_siblings` puts a card at
a position in its group (the end when none is given or it is past the end) and
renumbers the group; `renumber_siblings` closes the gap in a group a card left.
- `POST /cards` with `position` shifts the card's own group only.
- `POST /cards/insert` puts the new card just after `insert_after_card_id` in
  its group. A shot or note with no `parent_card_id` takes the scene of the card
  it follows (inserted after a scene, it goes first in that scene); a scene
  inserted after a shot goes after that shot's scene. The parent is checked with
  the same rules as create.
- `PUT /cards/{id}/reorder` takes a position within the card's group and
  refuses one outside 1..N for that group.
- `POST /cards/{id}/move` makes room in the target scene and closes the gap in
  the old one; a position past the end puts the shot last, below 1 is refused.
- `PUT /cards/{id}` with a new `parent_card_id` or `card_type` checks the
  parent with the create rules (a shot's parent must be a scene in the same
  storyboard), refuses a card inside itself or its own children, and refuses
  turning a scene with shots into anything else (its shots would be left with no
  scene). Turning a card into a scene clears its parent. The card goes last in
  its new group and its old group is renumbered.
- `DELETE /cards/{id}` renumbers only the deleted card's group.
- `PUT /scenes/reorder` numbers the listed scenes first; any scene left out of
  the list keeps its order after them.

## Card Creation Rules
- When creating a **scene**: `parent_card_id` must be null
- When creating a **shot**: `parent_card_id` must reference a valid scene (or auto-creates "Untitled Scene")
- When creating a **note**: `parent_card_id` is optional

## FCPXML Export
The FCPXML export groups clips by scene and adds scene markers:
- Scene cards get chapter markers with the scene title
- Shot cards get regular markers
- All clips maintain their hierarchical relationship

---

# Changelog

# Teleprompter Mode

MarkdownFilm includes a teleprompter mode for reading dialogue during filming.

## Features
- **White text on black background** - High contrast for easy reading
- **Times New Roman font** - Classic serif font for readability
- **Shot selection dropdown** - Select individual shots or view all shots
- **Prev/Next shot navigation** - Quick buttons to navigate between shots
- **Remote control sync** - Control from multiple devices (e.g., phone as remote)
- **Connection indicator** - Shows number of connected devices
- **Mirror mode** - Flip text horizontally for use with teleprompter mirrors.
  Mirroring is per device (issue #84): a phone that scans the pairing QR opens
  `?mode=display&mirror=1` and is mirrored at once, while the laptop stays
  unmirrored. `?mirror=1/0` wins, then the device's saved choice (`mirror` in
  `teleprompter_prefs_{id}`), then the default: display mode mirrored, the
  controller not. **Mirror this screen** flips only the current device; **Mirror
  displays** sends a `display_mirror` control that only display-mode devices
  obey. The display overlay (tap the phone) has its own Mirror button.
- **Adjustable scroll speed** - Control reading pace (10-200 pixels/second)
- **Adjustable font size** - Scale text from 24px to 120px
- **User preference persistence** - Speed, font size, and selected shot saved per storyboard
- **Auto-hide controls** - Controls fade when playing for distraction-free reading
- **Reading guide line** - Visual marker showing current reading position
- **Fullscreen support** - Immersive reading experience

## Keyboard Shortcuts
- `Space` - Play/Pause scrolling
- `←/→` - Previous/next shot
- `A` - Show all shots
- `M` - Toggle mirror mode
- `F` - Toggle fullscreen
- `R` - Restart from beginning
- `↑/↓` - Increase/decrease scroll speed
- Scroll wheel / trackpad / touch drag - Rewind or advance through the script
- `Page Up/Page Down` - Rewind/advance half a screen
- `Shift+↑/↓` - Rewind/advance one line
- `+/-` - Increase/decrease font size
- `Esc` - Exit teleprompter

## Accessing the Teleprompter
1. Open a storyboard
2. Click the "Teleprompter" button in the toolbar
3. The teleprompter opens in a new tab with dialogue from all shots
4. Use the dropdown to select specific shots, or navigate with arrow keys

## URL
`/storyboards/{id}/teleprompter` - Opens teleprompter view for storyboard
`/storyboards/{id}/teleprompter?mode=display` - Script only, for the phone on the mirror rig

## Shared Layout Across Devices (Issue #32)
Every device lays the script out in the same 900px-wide virtual column
(`VIRTUAL_WIDTH` in `app/static/js/teleprompter.js`) and shrinks it to fit
screens narrower than that; wider screens show it at its natural size,
centred. Line breaks, line count and script height are therefore identical
on a laptop and on a phone on the mirror rig.

- Font size and scroll speed are in virtual px, so they mean the same on every device.
- The scroll position is the number of virtual px of script that have passed
  the reading guide (40% down the screen). The same position puts the same
  line under the guide on every device.
- Positioning, scaling and mirroring are combined into one CSS transform on
  `#teleprompter-content` (`stageTransform`), so mirror mode keeps the scale.
- Playback ends when the last line passes the reading guide.

## Rewind and Position Sync (Issue #33)
- The scroll wheel, trackpad, touch drag, `Page Up/Down` and `Shift+↑/↓` move
  through the script on any device, and the other devices follow to the same line.
- Rewinding while playing pauses every device; advancing keeps playing. Press
  Play to continue from the new position.
- The device the user last touched is the driver: it sends a `position`
  control (virtual px) on every jump and every 250 ms while playing. The other
  devices keep scrolling on their own clock for smoothness and snap to each
  position they receive, so they cannot drift apart.
- Positions that arrive within 500 ms of a local action were sent by the
  previous driver before it heard about the jump, and are ignored.

## Teleprompter Controls Bar (Issue #85)
- The Exit button is the last item of the controls bar rather than a fixed
  button in the corner. The bar wraps (`flex-wrap: wrap`) and Exit is pushed
  right on whichever row it lands on, so it never covers Pair phone or the
  connection indicator. It hides with the bar during playback; Esc still exits.
- In display mode the tap overlay (Mirror, Controls, Exit) stacks vertically
  under 360px wide.

## Late Joiners and Display Mode (Issue #37)
- The server keeps each teleprompter room's latest `speed`, `fontSize`, `shot`,
  `play` and `position` (`TeleprompterManager.room_state`) and sends
  them as `{type: "teleprompter_state", state}` to every device that connects.
  A phone opened mid-take shows the same shot, size and position, playing.
- The room state wins over a device's saved preferences. When a device opens
  an empty room it gets `state: {}` and seeds the room with its own saved
  preferences. The state is dropped when the last device leaves.
- `?mode=display` (or the Display button) shows only the script and reading
  guide. A tap reveals Controls (back to the full page) and Exit; keyboard
  shortcuts other than Esc are ignored, and the display never sends its own
  clock. While playing it holds a screen wake lock where the browser supports it.

## Pairing a Phone with a QR Code (Issue #38)
- **Pair phone** on the teleprompter shows a QR code. Scanning it opens the
  teleprompter in display mode on the phone without logging in.
- `POST /api/storyboards/{id}/teleprompter/pairing` (any collaborator) returns a
  single-use code that expires after `TELEPROMPTER_PAIRING_MINUTES` (10) and
  replaces the storyboard's earlier unused codes (`teleprompter_pairings` table).
  The response also carries `absolute_url` and `qr_svg` (issue #83): the server
  draws the QR code with `segno`, so pairing works without any CDN. The URL is
  built on `APP_BASE_URL`, or on the address the laptop used when
  `APP_BASE_URL` is left at a localhost default, and is shown under the QR code.
  If the code cannot be saved (for example the migration was never applied) the
  endpoint returns 503 with the cause, and the dialog shows that text verbatim.
- `POST /api/teleprompter/pair {code}` exchanges it for a display token: a JWT
  with `scope: "teleprompter:display"` and the `storyboard_id`, valid for
  `TELEPROMPTER_DISPLAY_TOKEN_HOURS` (12). It can only read that storyboard's
  card hierarchy and join its teleprompter socket; every other endpoint returns
  403. It keeps the pairing user's access, so removing them stops it working.
- The phone stores the token as `teleprompter_display_token_{id}`, separate from
  `auth_token`, so reloading keeps working and the phone is never logged in.

## Teleprompter Position in the Editor
- The storyboard page always has a playhead, teleprompter or not: an outlined
  picture in the filmstrip (a red marker on the timeline until #372), a
  highlighted editor row and an outlined shot in the
  storyboard (the scene marker for a scene heading). It starts at the first
  scene, returns there if its card is deleted, and stays put when the last
  teleprompter closes. Clicking an editor row or dragging the marker moves it.
- While a teleprompter is open, the storyboard page shows where the reader is
  up to: a red playhead on the timeline and a highlighted row in the markdown
  editor. Both follow live as the teleprompter plays, scrolls or rewinds.
- The position is the line on the reading guide of the driving device (the
  device the user last touched): the last line to reach it, 40% of the way
  down the screen. Each rendered line carries `data-card-id` and `data-line`
  (its line in that card's `markdown_content`, or -1 for a heading);
  `cueAtReadingGuide()` finds it. (It used to be the line at the top of the
  screen, which differs between screens of different heights.)
- The driver sends `{type: "cue", card_id, line}` on the teleprompter socket
  whenever that line changes. The server keeps the latest cue
  (`TeleprompterManager.cues`) and relays it to the storyboard socket as
  `{type: "teleprompter_cue", cue}`; an editor that connects later gets it on
  connect, and `cue: null` clears the markers when the last teleprompter closes.
- The editor finds the row by parsing its own text (`parseMarkdownToScenes`
  records each card's `headerLine` and `sourceLines`) and taking the card at
  the cued card's place in the card list. The timeline places the playhead at
  the start of the cued shot plus the same share of its duration as the line's
  share of the shot's lines. The editor only scrolls to the row when the user
  is not typing in it.
- On a phone or tablet (below 992px) the editor stacks above the storyboard
  and the page itself scrolls, so following the playhead must not scroll the
  page: `isStackedLayout()` keeps the outline on the current shot without
  scrolling to it, and tapping a shot card scrolls the editor on screen without
  focusing it (which would open the keyboard). Below 768px each scene takes a
  row with two squareish shot cards side by side and a one-line dialogue
  preview (issue #120).
- It works the other way too: clicking a row in the editor, or a picture in
  the filmstrip (dragging the timeline marker until #372, when
  `cueAtTimelineSeconds` went with it), moves the highlight and the teleprompter to
  that line. The page sends `{type: "teleprompter_seek", card_id, line}` on the
  storyboard socket (`cueForEditorLine` / `cueAtTimelineSeconds` invert the
  mappings above). The server ignores it unless a teleprompter is open, stores
  it as the cue, sends `{type: "teleprompter_seek", cue}` to every teleprompter
  device and `teleprompter_cue` to the storyboard's other editors.
- Each teleprompter device puts that line (or the last rendered line before
  it; a card with no dialogue falls through to the next card) at the top of
  its own screen (`seekToCue`) without reporting a cue back. A device showing
  a single shot switches to the cued line's shot (a scene's first shot for a
  scene heading) on its own, without broadcasting it. A card it has not
  loaded yet (the script was edited after it opened) reloads the script first.
- The editor sync creates new shots one at a time. Created in parallel, the
  server could store a scene's shots out of order, so the storyboard and
  teleprompter disagreed with the editor and seeks landed on the wrong line.

## Live Script Updates on the Teleprompter
- Open teleprompters show script edits as they are saved. Every card change
  is broadcast to the storyboard room through `ConnectionManager.broadcast`
  (editor saves, the script API and the MCP server all go through the card
  handlers). For card, scene and shot changes it also sends
  `{type: "script_changed"}` to the storyboard's teleprompter room.
- Each teleprompter waits 400 ms for a burst of changes to settle, then
  reloads the script (`reloadScriptKeepingPlace`). The line at the top of its
  screen stays at the same spot, so edits above it don't make it jump, and a
  single-shot view stays on its shot by id. It doesn't report or broadcast
  anything for the reload.

## Keeping Late Joiners on the Same Text
- A seek from the storyboard page (and a reload after an edit) moves each
  open teleprompter by itself, possibly to another shot, without a `control`
  broadcast. Each device then sends `{type: "place", shot, position, cue}`,
  which the server records in the room state without broadcasting, so a
  device that opens later loads the same shot instead of the last one a
  `control` set. After a seek the cue is kept as `seek` in the room state
  until the next shot, restart or position control, and a joining device
  seeks to it as well.
- A seek puts the line on the reading guide, not the top of the screen. The
  guide's position is the same virtual position on every device whatever its
  height, so after a seek every device has the same `scrollPosition` and
  nothing jumps when one starts playing and broadcasts its position. The
  playhead follows the same line, so it stays on the clicked line.
- A seek while no teleprompter is open is kept as a pending seek; the first
  device to open the room gets it as `seek` in its `teleprompter_state`,
  seeds the room and moves to that line.
- A seek or reload doesn't report the shot top it passes on the way, so the
  storyboard playhead stays on the picked line.

## Dialogue Extraction
The teleprompter extracts dialogue from markdown using these patterns:
- `@CHARACTER` - Character name cue (displayed in yellow)
- `(parenthetical)` - Acting directions (displayed in italic gray)
- Following lines - Dialogue text (displayed in white)
- `### Scene Heading` - Scene markers (displayed in light blue)

---

## 2025-12-08
### Teleprompter Remote Control (Issue #21)
- **Remote Control**: Multiple devices can control the same teleprompter
  - WebSocket connection for real-time sync between devices
  - Any connected device can control speed, font size, shot, play/pause
  - Connection indicator shows number of connected devices
  - Automatic reconnection on connection loss
- **Use Case**: Control teleprompter from phone while filming

### Teleprompter Shot Selection (Issue #20)
- **Shot Selection**: Added dropdown to select individual shots
  - Filter dialogue to show only selected shot
  - Prev/next buttons for quick navigation between shots
  - Keyboard shortcuts: ←/→ for prev/next, A for all shots
- **User Preferences**: Persist settings per storyboard
  - Scroll speed saved and restored
  - Font size saved and restored
  - Selected shot saved and restored

### Teleprompter Mode (Issue #17)
- **New Feature**: Added teleprompter view for reading dialogue during filming
  - Black background with white Times New Roman text
  - Mirror mode for teleprompter mirrors
  - Adjustable scroll speed and font size
  - Play/pause with keyboard shortcuts
  - Auto-hiding controls during playback
  - Reading guide line for tracking position

### Hierarchical Scene/Shot Model
- **Swimlane UI**: Replaced flat card grid with hierarchical swimlane view
  - Scenes display as horizontal lanes with shots inside
  - Drag-and-drop reordering for both scenes and shots
  - Cross-scene shot movement support
  - Collapsible scenes for focused viewing
- **Data Model**: Enhanced card hierarchy using `parent_card_id`
  - Scene cards have null parent
  - Shot cards require a parent scene
  - Auto-create "Untitled Scene" for orphan shots
- **Lazy Migration**: Automatic detection of scenes from ### headings and INT./EXT. prefixes
- **New API Endpoints**:
  - `GET /api/storyboards/{id}/cards/hierarchy` for hierarchical data
  - `POST /api/storyboards/{id}/cards/{id}/move` to move shots between scenes
  - `PUT /api/storyboards/{id}/scenes/reorder` to reorder scenes
- **WebSocket Updates**: New broadcast types for scene operations
- **FCPXML Export**: Enhanced with scene chapter markers
- **Database Migration**: Added composite indexes for efficient queries

## 2025-12-07
### Email Verification Feature
- **Email Verification System**: Added email verification for new user accounts
  - Verification emails sent automatically on registration (when email is configured)
  - Secure random tokens with 30-day expiration
  - API endpoints for verification and resending emails
  - Web page for verification flow with loading/success/error states
- **New Database Table**: `email_verification_tokens` stores verification tokens
- **Email Templates**: HTML email template with responsive design
- **Configuration**: Environment variables for SMTP settings
- **Tests**: Comprehensive test suite for email verification functionality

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

# Project Organiser (Epic #55)

## Rename and Delete Projects (Issue #75)
- `GET /api/storyboards`, `GET /api/storyboards/{id}` and `PUT /api/storyboards/{id}`
  return `role` (`owner`, `editor` or `viewer`): the current user's role on each
  storyboard, looked up for the whole list in one query (`list_roles`).
- `partials/project_modals.html` holds the *Edit project* and *Delete project*
  modals; `static/js/project_actions.js` drives them (`openEditProjectModal`,
  `openDeleteProjectModal`, `canManageProject`). The project chooser and the
  editor both include them.
- The chooser shows Rename/Delete only when `role == "owner"` and a role badge
  otherwise. The editor's Options menu hides Edit Details and Delete
  (`.owner-only`) from collaborators. The API still enforces owner-only on
  `PUT` and `DELETE` (403).

## Archive Projects (Issue #73)
- `storyboards.archived_at` (nullable timestamptz, migration `d5a1e7c3b9f2`).
- `POST /api/storyboards/{id}/archive` and `/unarchive` are owner-only (403
  otherwise) and return the storyboard with `archived_at` and `role`. Archiving
  an archived storyboard keeps its original `archived_at`.
- `GET /api/storyboards?include_archived=true` lists archived storyboards too;
  by default they are left out. `GET /api/storyboards/{id}` still opens them, so
  collaborators' links keep working.
- Archived storyboards **still count** towards the plan's storyboard limit, so
  archiving is not a way around it.
- The chooser has a **Show archived** switch; archived cards are dimmed
  (`.storyboard-archived`) with an Archived badge and an Unarchive button. The
  delete dialog's **Archive instead** button and the editor's Options →
  Archive/Unarchive use `setProjectArchived()` in `project_actions.js`.

## Card Actions on Hover (Issue #76)
- On the project chooser the Rename/Delete buttons (`.storyboard-actions`) are
  hidden with `opacity: 0` and shown on `.storyboard-card:hover` and
  `:focus-within`, so they are still reachable with Tab. Using opacity keeps
  the footer height, so cards do not jump. Touch screens (`hover: none`)
  always show them.

## Project Folders (Issue #74)
- `project_folders` (per user, nestable through `parent_folder_id`) and
  `storyboards.folder_id` (`ON DELETE SET NULL`), migration `e8c4f2a6d1b7`.
- API (`app/api/folders.py`): `GET/POST /api/folders`, `PUT /api/folders/{id}`
  (rename, `position`, or move with `parent_folder_id`; moving into itself or
  a subfolder is a 400), `DELETE /api/folders/{id}` (deletes its subfolders and
  moves their storyboards to the root). Other users' folders are 404.
- `PUT /api/storyboards/{id}` takes `folder_id` (owner only; `null` moves it to
  the root). List and get responses return `folder_id` only to the owner, so
  collaborators never see the owner's folders.
- Chooser (`static/js/project_folders.js`, `static/css/storyboards.css`): a
  260px collapsible left panel with **New folder** and a tree of folders and
  project leaves. *All projects* shows every project (owned and shared) and is
  the drop target for "no folder"; a folder shows only the projects directly
  in it; *Shared with me* lists other people's projects and cannot be filed.
  Projects move by native drag and drop (cards and tree entries carry
  `data-project-id`) or **Move to folder** (touch-friendly). The selected node
  and collapsed state live in `localStorage['project_chooser_prefs']`.
- The chooser loads up to 100 projects in one request to build the tree.
- Archived projects stay hidden in every folder unless **Show archived** is on.
## Layered Placeholder Generator (Issue #78)
- `app/services/placeholder_layers.py` draws a card's thumbnail from a
  `PlaceholderConfig` (framing, people 0-4, figure, background, sky, camera
  angle, camera move, orientation, label up to 60 characters), after Final
  Cut Pro's Placeholder generator. Layers are drawn in order: background,
  sky, figures, foreground (OTS shoulder / POV hands), move arrow, label.
- The config is stored in `cards.placeholder_config` (JSON, migration
  `c4a9e2f7b315`). Null keeps the classic picture for the camera direction,
  so existing cards look the same until someone edits their thumbnail.
- `PUT /api/storyboards/{id}/cards/{card_id}` takes `placeholder_config`;
  an explicit `null` clears it. The value is validated, filled with defaults
  and broadcast to collaborators with the rest of the card.
- `GET /api/placeholders/image?config=` renders an encoded config
  (base64url JSON), `GET /api/placeholders/options` returns the editor's
  option groups and defaults, and `GET /api/placeholders/defaults?camera_direction=`
  returns the starting config for a camera direction (used by Reset).
- `GET /api/storyboards/{id}/cards/{card_id}/thumbnail` returns the card's
  own image for API clients; the FCPXML export uses the same image.
- Rendering is cached by config (LRU, 256 entries).
- "MCU" camera directions now map to medium close-up rather than close-up.

## Thumbnail Editor (Issue #79)
- In the card details modal an **Edit** button appears on hover or keyboard
  focus of the thumbnail (always on touch screens). It opens a panel as a
  column beside the fields, like Final Cut Pro's inspector, with its own live
  preview at the top. Since #330 the panel no longer covers the form: the
  form is a grid (fields | panel, one footer below), the dialog widens to
  1100px while it is open (`.thumbnail-open` on `.modal-dialog`), and below
  768px the panel stacks under the fields. Opening the dialog closes the
  shot card's "..." menu.
- `static/js/thumbnail_editor.js` builds the panel from
  `GET /api/placeholders/options`, so the page never hard-codes options.
  Controls redraw both previews after a 150ms debounce.
- **Reset to shot type** loads `GET /api/placeholders/defaults` for the
  current camera direction; **Use camera direction** drops the custom
  thumbnail (saved as `placeholder_config: null`).
- The config is saved with the card form; the storyboard grid then shows it.
  Shot cards have a picture button that opens the modal with the panel open.
- Keyboard: focus moves into the panel when it opens, Tab carries on to the
  dialog's footer, and Esc closes the panel before the modal (a capture-phase listener stops
  the key reaching Bootstrap's modal handler). Focus returns to Edit.

## MCP Server (Issue #80)
- `app/mcp_server/` exposes FilmColab to agents with the MCP Python SDK
  (`mcp` 2.x, `MCPServer`). Tools are thin wrappers over the REST API called
  with the user's bearer token, so permissions, card limits and WebSocket
  broadcasts are unchanged. Served two ways: `python -m app.mcp_server`
  (stdio, talks to `FILMCOLAB_URL`) and `POST /mcp` on the app (stateless
  streamable HTTP with JSON responses; the tools call the API in-process
  through `httpx.ASGITransport` with the caller's own `Authorization`).
- Personal API tokens (`api_tokens`, migration `f3b8d1a6c2e9`): `fc_` + 43
  random characters, stored as SHA-256 with a 10-character display prefix.
  `get_current_user` accepts them alongside JWTs; `get_session_user` (JWT
  only) guards `/api/auth/tokens`, so a token cannot mint or revoke tokens.
  At most 20 active tokens per user. Managed from a card on the profile page
  (`static/js/api_tokens.js`); the token is shown once.
- `set_script` needed the editor's markdown → cards logic on the server:
  `script_parser.parse_editor_scenes`, `insert_missing_shot_markers` and
  `cards_to_markdown` port `parseMarkdownToScenes`,
  `insertMissingShotMarkers` and `cardsToMarkdown`.
  `services/script_sync.write_script` applies the same index-by-index sync
  as `syncMarkdownToCardsRealtime` by calling the card API handlers.
  Exposed as `GET/PUT /api/script/storyboards/{id}/markdown`.
- Tools: list/get/create/update storyboard, get/set script, list/create/
  update/delete/move card, get_thumbnail_options, set_card_thumbnail,
  export_fcpxml (saved to `FILMCOLAB_EXPORT_DIR` over stdio, base64 over
  HTTP), get_shot_list, get_call_sheet. Resources:
  `filmcolab://storyboards/{id}/script` and `/cards`.
- Found while porting: `parseMarkdownToScenes` drops text that has no `!`
  marker (its orphan-shot branch never runs because `saveCurrentCard` clears
  the buffer first). The editor hides this by inserting `! SHOT` markers;
  `set_script` does the same. Since #323 text before the first heading or
  marker gets a `! SHOT` line too, so none is ignored.

## Tabbed Sidebar (Issue #82)
- The Characters, Script, Lists, Notes and Comments panes are now tabs of one
  right-hand sidebar with a vertical icon strip, so only one is open at a
  time. The header reads Editor · Timeline · Sidebar (named after the current
  tab) · Teleprompter · Options.
- `static/js/sidebar.js`: `openSidebarTab(name)` replaces the five
  `toggle*Pane()` functions; clicking the tab that is showing collapses the
  sidebar. Each tab still loads its data when shown (characters, notes,
  comments).
- The sidebar is resizable from its left edge, and its width is clamped so
  the storyboard grid keeps at least 320px beside the editor. The open tab,
  collapsed state and width persist in `localStorage`
  (`storyboard_sidebar`).
- Script's Expand is replaced by a general **Maximise panel** button at the
  bottom of the strip; Esc restores.
- Keyboard: Alt+1..5 open the tabs (matched on `event.code`, as Alt+digit
  types a symbol on a Mac), and the arrow keys, Home and End move along the
  strip.
- Below 992px the sidebar stacks under the storyboard with its tabs in a row.

## Slash Command Menu in the Script Editor
- Typing `/` at the start of a line or after whitespace in the markdown editor
  (and the card editor's script field) opens a menu of md2script elements,
  ported from Markdown Studio's CodeMirror slash menu to a plain textarea.
- `static/js/slash_menu.js`: `SLASH_COMMANDS` lists the elements (scene
  heading `###`, shot `!`, shot title `##`, transition `>>`, action, dialogue
  `@`, parenthetical `()`, comment `//`, note `// Note:`, duration
  `// Duration:`, separator `---`). `storyboard_detail.js` adds a
  `Dialogue: NAME` entry per character with `characterSlashCommand`.
- Typing filters by label, then keyword (including the marker, e.g. `/!`);
  arrows or Ctrl+N/P move, Enter or Tab inserts, Escape closes. The menu
  closes when the caret leaves the query, a line break is typed, or a space
  follows a query with no matches.
- `slashCommandEdit` swaps `/query` for the markdown and selects the
  placeholder. Block elements move to their own line; elements marked
  `blankBefore` get an empty line above (so action after dialogue ends the
  dialogue block). Parentheticals and comments stay inside the block.
- The edit goes through `execCommand('insertText')` so Ctrl+Z restores the
  typed `/query`, with a `setRangeText` fallback.

## Tab writes the next script element (#580)
- `static/js/script_next.js`: `scriptLineKind` reads a line on its own,
  `scriptElementAt` tells dialogue (a line in a block under an `@` cue) from
  action, `scriptElementBefore` skips blanks and comments upward.
  `nextCommands(element, { style, characters })` gives `{ hint, title,
  commands }`: start/separator/transition -> heading; scene or `##` title ->
  shot types (`nextShotCommands`, YouTube setups or film shots); shot ->
  character cues, action, new character; cue or parenthetical -> the dialogue
  line; dialogue or action -> other speaker first, then action, New shot
  (whose `then` opens the shot types) and New section/scene.
- `tabNextAt(text, start, end, options)` returns null (Tab left alone) for a
  selection, a caret inside a line's words or the end of a comment line.
- One command is written straight in with the slash menu's `insert`; several
  open `openList` (trigger `tab` in `slash_menu.js`: no trigger character,
  numbered items, a title and a help line; digits pick while nothing is typed).
- The hint (`.script-tab-hint`, aria-hidden) sits in the editor wrapper on an
  empty line, placed with `measureEditorLineTop`. Nothing is attached where
  `(hover: none)` matches (phones, tablets without a keyboard).

## Shot type list on a shot
- Resting the pointer on a shot for 500 ms (`SHOT_TYPE_MENU_DELAY`) opens a
  list of the shot kinds (`SHOT_KIND_LABELS`) beside it; a quicker pass shows
  nothing. It opens on a `!` line in the script (the drawn `.hl-shot` under
  the pointer, matched to the nth `!` line), on `.outline-shot`,
  `.filmstrip-shot` and `.shot-card`, on a selection inside one `!` line, and
  on keyboard focus (`:focus-visible`) in the outline and filmstrip.
- `static/js/shot_type_menu.js`. Picking a kind rewrites only that `!` line to
  `SHOT_KIND_DIRECTIONS[kind]` (each reads back as its kind through `shotKind`),
  keeping the indent, then fires `input` so it saves and Undo takes it back.
  A shot named by a `## Title` above its marker is found from its parsed card.
- The list stays open while the pointer crosses to it (250 ms grace), and
  closes on leaving both, a key in the script, a scroll, a press elsewhere or
  Escape. Viewers get no list.

## `@` Character Autosuggest in the Script Editor
- `attachSlashMenu` also opens on `@` (same placement rule as `/`, so email
  addresses don't trigger it), listing names from its `getCharacters` option.
  `storyboard_detail.js` passes `scriptCharacterNames`: the storyboard's
  characters, then any other `@CUE` lines already in the script, deduped by
  upper-cased name.
- Each name becomes a `characterMentionCommand`. At the start of a line it
  writes `@NAME` plus a newline (with a blank line above, like other dialogue);
  mid-line it is marked `inline` and writes just `@NAME`.
- The `/` menu's Dialogue command has `opens: '@'`: with characters to offer
  it types `@` and opens the character list in place; with none it keeps its
  `@CHARACTER` placeholder.
- An `@` list with no matches hides and stops capturing Enter/Escape, so a
  new name can be typed. The menu state carries its `trigger` character.


## Sharing a Storyboard (Epic #132)

**Share** on the project's top bar (or its "..." menu) opens the Share dialog
(`partials/share_modal.html`, `static/js/share_dialog.js`). It replaces the old
"Share feature coming soon" stub.

### Roles
- **Owner**: always `storyboards.user_id`. Ownership is never granted: the API
  accepts only `editor` and `viewer`, and a legacy collaborator row with role
  `OWNER` counts as an editor (`collaborator_role`). Only the owner can rename,
  archive, delete or share.
- **Editor**: changes the script, cards, characters and notes. Notes save via
  `PUT /api/storyboards/{id}` with `notes` alone, which editors may send; any
  other field stays owner-only.
- **Viewer**: reads, comments, exports, sees lists and runs the teleprompter.
  The page adds `body.view-only` (`applyViewOnly`): the script and notes are
  read-only, Sortable is off, editing entry points return early and the
  add/edit/delete controls are hidden by `storyboard.css`. The API still
  refuses every write with 403.

### Collaborator API (`app/api/collaborators.py`)
- `GET /api/storyboards/{id}/collaborators` (any role): the owner first, then
  collaborators, each with `user_id`, `username`, `full_name`, `role`,
  `invited_at`, `accepted_at`. Email addresses are never returned.
- `POST .../collaborators` (owner) `{username | email, role}`: exactly one of
  username or email (case-insensitive). 404 "User not found" for no account,
  400 for the owner or someone already added. Sets `accepted_at`.
- `PATCH .../collaborators/{user_id}` (owner) `{role}`.
- `DELETE .../collaborators/{user_id}`: the owner removes anyone; a
  collaborator may remove only themselves (leave). The removed user's
  storyboard and teleprompter sockets are closed with code 4003
  (`disconnect_user` in `websocket_manager.py`, which now maps each socket to
  its user).
- `(storyboard_id, user_id)` is unique in the database (migration
  `b7e2c9d4a1f6`).

### Invitations (`app/api/invitations.py`, `storyboard_invitations`)
- `POST /api/storyboards/{id}/invitations` (owner) `{email, role}`: for an
  email with no account (409 if it has one). Returns `invite_url`
  (`APP_BASE_URL/invite/{token}`, or the request's host while `APP_BASE_URL`
  is localhost) and `email_sent`. The email (`templates/email/invitation.html`)
  goes out as a background task only when mail is configured. Inviting the
  same address again issues a new token and expiry, so the old link stops
  working.
- `GET .../invitations` (owner): invitations not yet accepted, with `expired`.
  `DELETE .../invitations/{id}` (owner) revokes one.
- `GET /api/invitations/{token}` (no login): `storyboard_title`,
  `invited_by_username`, `role` and `status` (pending, accepted, expired).
- `POST /api/invitations/{token}/accept` (logged in): makes the caller a
  collaborator with the invited role and returns `storyboard_id`. Someone who
  already has access just uses the invitation up. 410 when used or expired.
- The token is the credential: it is single-use and expires after
  `INVITATION_EXPIRE_DAYS` (default 14), and the account that accepts it need
  not have the invited email address, since people often register with a
  different one.

### Invitation page and `?next=`
- `/invite/{token}` (`invite.html`, `invite.js`) shows the invitation. Logged
  in, **Accept and open** accepts it and opens the storyboard. Logged out,
  **Create account** and **Log in** link to `/register?next=/invite/{token}`
  and `/login?next=...`.
- Login, register (which passes `next` on to login), the login/register links
  and `redirectIfAuthenticated` follow `next` only when `safeNextPath` accepts
  it: a path starting with a single `/` and no backslash, so a crafted link
  can't redirect off-site.

### Not in this epic
- A public read-only link (`storyboards.is_public` is still unused).
- Plan collaborator limits from the billing page (#139).

## Auto-updating container and What's new

**Updating on its own.** Every merge to `main` that passes CI builds a multi-arch
image (`.github/workflows/image.yml`) published as
`ghcr.io/kevinmcaleer/filmcolab:main` and `:main-<commit>`, with the build name
baked in as `BUILD_VERSION`. On the server, the `watchtower` service (compose
profile `autoupdate`) polls every 5 minutes and restarts only the labelled app
container on a new image; the entrypoint runs migrations on start. Copied from
BetterCad's setup.

**What's new.** Release notes live one per pull request in
`app/whatsnew/notes/YYYY-MM-DD-short-name.md`. `app/services/release_notes.py`
parses them (heading, paragraphs, `- ` lists, `**bold**`, `` `code` ``) and
`GET /api/whats-new` serves them with the build name. `whats_new.js` loads them
2.5 s after page load, compares with the ids in `localStorage`
(`filmcolab.whatsNew.seen`) and shows a card naming up to three unseen
changes; **See what's new** and the footer link open a dialog of every note by
day. First visits mark everything seen without a card. Rules for writing notes:
`docs/whats_new.rst`.

## Design system (epic #194)

FilmColab is moving onto the design system BetterCad uses. Rules and the token
table: `docs/design_system.rst`.

**Tokens (#177).** `app/static/design/tokens.json` holds the colours (Light and
Dark), type styles, spacing, radius and shadows, each with a usage note.
`scripts/build_tokens.py` generates `app/static/css/tokens.css` (`--fc-*`
variables, `[data-theme]` blocks and `.fc-type-*` classes); `--check` fails when
it is stale, and so does `tests/test_design_tokens.py`. `base.html` and
`teleprompter.html` load it before every other stylesheet.

**Bootstrap theme (#178).** `app/static/css/theme.css` maps Bootstrap's CSS
variables (root, buttons, forms, cards, menus, dialogs, tables, badges, alerts,
the top bar) onto the tokens; `base.html` loads it after `tokens.css`. The
generator also writes `--fc-rgb-<name>` triplets for Bootstrap's
`rgba(var(--bs-*-rgb), a)` utilities. The old `:root` variables in `style.css`
and `storyboard.css` are gone. `marked` and `sortablejs` are pinned.

**Enforcement (#179).** `tests/test_design_rules.py` fails on a literal colour
in a stylesheet, an inline `style=` in a template, or a text pair under 4.5:1 in
either theme. Older files have an allowance (the count they still hold) that
may only shrink; new files start at zero.

**Scales (#180).** Every `font-size`, `border-radius`, `box-shadow` and
`font-family` in the stylesheets now reads from a token (25 font sizes became
six type styles; nothing is under 11px), page-level `z-index` values use the new
`--fc-layer-*` tokens, and the phone breakpoint is 767.98px throughout. A test
keeps it that way.

**Buttons (#182).** Four kinds at one size: `btn-primary` (one per view),
`btn-light` (quiet; pressed toggles add `.active` and `aria-pressed`),
`btn-danger`/`btn-outline-danger` and `btn-link`. The other Bootstrap variants
and `btn-sm`/`btn-lg` are gone from templates and JS, icon-only buttons are
named, and `tests/test_design_rules.py` enforces all three.

**Dark theme (#181).** `app/static/js/theme.js` loads in `<head>` and sets
`data-theme` (and Bootstrap's `data-bs-theme`) on `<html>` before first paint:
the saved choice, else the device's `prefers-color-scheme`. The account menu
offers Light, Dark and System; the choice is kept in `localStorage`
(`filmcolab.theme`) and on the profile (`users.theme`, set through
`PUT /api/auth/me`), and a browser with no choice adopts the profile's.
`storyboard.css` now holds no literal colours, so the project page follows the
theme; the playhead and current script line use the accent. The teleprompter
does not load `theme.js` and keeps its own dark surface.

**App shell and naming (#183).** One 46px top bar on every page (`.app-bar`:
brand, Projects, account menu) with `<header>`, `<nav>`, `<main id="main">` and
a skip link; it no longer collapses, so there is no hamburger. The footer is
one quiet line (`.app-footer`) and is hidden on the project page
(`body.app-workspace`), where What's new sits in the account menu. The product
is "FilmColab" everywhere, and a piece of work is a "project" in every label
and message ("Storyboard" names the shots pane only); code, routes and the
database keep `storyboard`.

**Dialogs and Undo (#184).** No script calls the browser's `alert`, `confirm`
or `prompt` any more (a test guards it). `app/static/js/dialogs.js` gives
`askConfirm`, `askText` and `showUndoToast`. A new scene or shot is created at
once with a starting title and named in place (`renameInPlace`); a rename in
progress survives the cards being redrawn. Deleting a shot, an empty scene, a
comment or an unused character hides it at once and shows an Undo toast; the
server delete runs when the toast times out or the page closes. A scene with
shots, a character who speaks in the script and an API token ask first, and
the dialog says what will go ("Delete scene 2 and its 3 shots?").

**UI text (#185).** Every button, heading, placeholder, toast and error was
rewritten to the "Writing UI text" rules in `claude.md`: sentence case, no
exclamation marks or "successfully", and errors that say what to do next.
Toasts for results already on screen are gone. `showFlashMessage` now takes
plain text, shows its kind as an icon with a spoken word, and keeps errors
until dismissed. `countOf(n, noun)` replaces "(s)".

**Script colours (#188).** The editor's highlight classes read only `script-*`
tokens, now including `script-parenthetical`, `script-separator`,
`script-error` and `script-selection`; each text colour holds 4.5:1 on the
editor surface and on the current-line band in both themes (in the contrast
test). A whole line in brackets is highlighted as a parenthetical. Selected
text uses the selection token, and the slash menu's icons wear the colour
their line gets in the script.

**Projects page (#189).** Each project is a tile on `bar`: a strip with one
block per scene in the scene colours (as wide as its share of the shots), the
name, "3 scenes, 5 shots, 0:59" and "Edited 2 days ago", with Rename, Move to
folder, Archive and Delete in one "..." menu. The list API fills in
`scene_shots`, `duration_seconds` and `edited_at` for this in one query. The
count reads "1 of 1 on the Free plan"; at the limit a `warn-soft` notice with
`warn-ink` text explains why New project is off and links to Upgrade. With no
projects the page is one sentence and the primary button. The folder panel is
a `rail` list of 32px rows with `accent-soft` selection, and no longer repeats
the projects.

**Account pages (#190).** Log in, Create account, Verify email, Profile and
Billing share one page pattern: `body.app-page` on `stage`, a `.page` with an
`h1.page-title`, content on a `.page-panel`, sections separated by a `line`.
A form is 360px wide with labels above its fields, and an error is said under
its field (`setFieldError`, `aria-invalid`). Status is words, not badges.
Billing outlines the current plan in `accent` and has one primary button. The
verification email takes the Light token values from `tokens.json`
(`email_theme()`), so it matches the app.

**Teleprompter (#191).** Always dark (`data-theme="dark"` on the page). The
script is on `prompter-bg` in the `prompter-*` colours; the one control bar,
More menu and sheets use the Dark theme's surfaces and the app's buttons, with
Play the only primary and the Mirror toggles marked `aria-pressed`. Sliders
show "1.0×" and "48 px". Keys are named in tooltips and listed in a Keyboard
shortcuts sheet, which replaces the on-screen legend. The bar fades three
seconds into play. The reading typeface is Serif or Sans, saved per device.
`teleprompter.css` has no literal colours and the page has no inline handlers.

**Accessibility (#192).** One 2px `accent` focus ring on every control, with
Bootstrap's focus shadow off. Close buttons are named, hover-only actions show
on keyboard focus and on touch screens, the editor's status line is a live
region, and one `prefers-reduced-motion` rule stills every transition. axe
runs on every template in `npm test`, and `npm run a11y` runs it in a real
browser on every page in Light and Dark. Conventions are in
`docs/accessibility.rst`.

**Gallery and written rules (#193).** `/gallery` (only when `DEBUG=true`)
shows every component on one page in either theme, built from the classes the
pages use. `npm run a11y` checks it with the other pages, and `npm run visual`
compares screenshots of it and of the main pages with ones saved on the same
machine. The design system has its own page, https://claude.ai/artifact/BGseJhXsWUREnRejWW8aQM,
with the tokens, the rules and each component; `claude.md` links it under
"Building UI" with the six questions to answer before a bigger change.

**Project page layout (#186).** Agreed with Kev from a mockup first. The one
46px top bar now carries the project name, the Live status (a dot and a word
in `muted`) and the tools: Script, Timeline and Panel toggles, Teleprompter,
Share, Export and a "..." menu. The page is a flex column that fills the
window with no page scroll and no magic-number heights; each pane scrolls
itself. The timeline is a slim strip with its zoom buttons in one row, and
hiding it is remembered on the device. Pane heads are `panel-title` with 32px
controls ("Script", "Storyboard"), the format hint is behind a "?" button, and
the counts sit under the script. The side panel's rail is 72px with a name
under each icon. At 992px and below the page shows one view at a time (Script,
Storyboard, Timeline or Panels) from tabs under the bar, and the tools move
into the "..." menu. At 1440 by 900 the script shows 31 lines (about 15
before).

**Shot cards, scene markers and timeline (#187).** A scene's colour is one of
the eight `scene-*` tokens by its position: `.scene-colour-N` sets `--scene`,
and the timeline block, the scene marker, the tint behind the scene's shots
(12% of the colour) and the project tile's strip all read it. The script no
longer builds `hsl()` colours. Cards do not lift on hover; a shot card is on
`bar` with a 1px `line` border and `radius-md`, its title in `ui-strong` and
its length in `micro` with tabular numerals. Edit, Edit thumbnail and Delete
are in a "..." menu that is always on the card, so touch and keyboard users
can reach them.

**Storyboard sheet on phones (#233, epic #227).** Kev asked for the storyboard
to be a sheet like the console in Snakie. Below 768px the script is always on
show and the storyboard sits under it in a sheet whose bar can be dragged, or
its grip tapped, to rest minimised (the bar alone), at 45% or at 78% of the
column. A drag is freeform and is drawn onto a stop only within 40px of it.
The snap rules are a port of Snakie's `sheet-snap.ts` and `CompactSheet.tsx`
into `app/static/js/storyboard_sheet.js`, with the size and the timeline
choice kept in `localStorage` under `filmcolab.sheet`. The sheet's bar takes
over from the view tabs at this size: Storyboard and Panels pick what the
sheet holds (through `showWorkspaceView`), and the timeline is a strip above
the script that is off until asked for. Focusing the script folds the sheet
for the on-screen keyboard without changing the remembered size, and a tab
pick raises a folded sheet to half. Because the sheet scrolls itself, the
playhead's shot is scrolled into view on phones again. Upright tablets keep
the one-view-at-a-time layout.

**Storyboard sheet at every width (#312, epic #227).** Kev asked for the sheet
on desktop too. The sheet is no longer inside a phone media query:
`.split-pane-container` is a grid at every width, with the script, the sheet's
bar and the storyboard as rows of the first column, and the side panel in its
own columns to the right on wide windows. The side-by-side split, its divider,
the Script toggle and the row of view tabs that upright tablets had are gone.
Windows of 992px and below (tablets as well as phones) get the Storyboard and
Panels tabs and the timeline button in the sheet's bar, and fold the sheet when
the script is focused; wide windows keep the top bar's Timeline and Panel
toggles and never fold on focus. Drags are followed on the document, because a
mouse leaves the bar as soon as it moves quickly, and `data-sheet-dragging` on
the workspace stops text being selected under the pointer meanwhile.

**Panels as sheet tabs (#314, epic #227).** Kev asked for Characters, PDF,
Lists, Notes and Comments to move from the right-hand side panel into the
sheet. The sheet's bar now carries six tabs at every width (Storyboard plus
the five panels, which keep their `sidebar-tab-<name>` ids), and the sheet's
body shows the storyboard or the chosen panel. `sidebar.js` keeps
`openSidebarTab`, `closeSidebar` and the saved `{tab, open}` state and sets
`data-view` on the workspace itself; `showSheetTab(name)` is the one entry
point for a tab press. The rail, the resize divider, the panel width,
Maximise, the top bar's Panel toggle and `showWorkspaceView` are gone, and the
grid has a single column. The tab row has `touch-action: pan-x`, so a sideways
swipe scrolls it and an up or down drag from a tab still moves the sheet.

**Swipes scroll, a hold drags (#213, epic #227).** Each shot Sortable in
`initializeSwimlanesSortable` has `delay: 250`, `delayOnTouchOnly` and
`touchStartThreshold: 5`, so a finger that moves scrolls the storyboard and
only a press and hold picks a card up; a mouse still drags at once. The
picked-up card gets `.shot-card-picked` (accent ring, pop shadow).
`handleShotReorder` returns early when the card ends where it started, so a
pick-up and put-down sends nothing.

**PDF tab renders on open.** Kev asked for the PDF tab to re-render every time
it is switched to. `onSidebarTabShown('script')` calls
`renderScript({ quiet: true })`, as does page load when the tab was left open
(after the script has arrived). Quiet means an empty script shows the empty
state without a warning; the Render button still warns. A render counter
drops a slow render that a newer one has overtaken, and the previous PDF's
object URL is revoked.

# YouTube workflow (epic #212)

## What kind of video a project is (issue #196)

A project (`storyboards` row) can say what kind of video it is, so videos can
be grouped and later compared by performance. All six fields are optional and
existing projects are unchanged (migration `c5f1a8d2e7b3`):

- `video_format`: tutorial, review, build, explainer, walkthrough, showcase or
  other (`VideoFormat` in `app/api/storyboard_schemas.py`)
- `series` (free text, up to 120 characters)
- `tags` (JSON list; trimmed, blanks and case-insensitive repeats dropped, at
  most 20 of 40 characters each)
- `target_seconds` (1 to 36000), `hook_style` (free text; the dialog suggests
  Question, Result first, Demo first, Problem and fix, Story, Bold claim) and
  `target_publish_date`

`POST /api/storyboards` and `PUT /api/storyboards/{id}` take them; on PUT a
field that is sent is set, so `null` (or a blank string) clears it.
`GET /api/storyboards` filters by `video_format` and `series`. The MCP tools
`create_storyboard`, `update_storyboard` and `list_storyboards` take the same
fields, so the outline agent can fill them in.

The *Edit project* dialog (Edit details, on the tile menu and the project
page) has a "The video" section; the target length is typed as minutes:seconds
and the Series field suggests series already in use. Tiles show the format and
series as tags, "8m 0s planned, publish by Dec 20, 2026", and the topic tags.
Above the tiles, Format, Series and Tag filters list only the values the loaded
projects use and narrow the tiles in the selected folder.
## Published videos (issue #201)

A project can be linked to the YouTube videos it became, so each video can be
traced back to its script and storyboard (and, later, its stats, #203).

**Table.** `published_videos` (migration `d8a3c6e1f4b2`, model
`app/models/published_video.py`): project, platform (`youtube`), video id,
kind (main, short, live), `is_main`, title, thumbnail URL, published at,
length in seconds, linked by. Unique per project and video; deleted with the
project.

**Lookup without sign-in.** `app/services/youtube.py`: `parse_video_ref`
accepts watch, `youtu.be`, `/shorts/`, `/live/` and `/embed/` URLs (also
`m.` and `music.`) or a bare 11-character id, and refuses anything else with a
message that shows a valid example. A `/shorts/` link makes the video a short
and `/live/` a live video unless a kind is given. `fetch_video_details` uses
the Data API (`videos?part=snippet,contentDetails`) when `YOUTUBE_API_KEY` is
set, otherwise oEmbed; a failed lookup returns empty details and the link is
still made, so the details can be typed.

**API** (`app/api/videos.py`): `GET/POST /api/storyboards/{id}/videos`,
`PUT/DELETE /api/storyboards/{id}/videos/{video}`. Listing needs access;
changes need editor or owner. Typed details win over looked-up ones. The first
video becomes main; `is_main: true` moves it. A repeat link is a 409. The
project list adds `main_video` (id, title, thumbnail, link) to each project in
one query. MCP: `link_video`, `list_videos`.

**UI** (`app/static/js/published_videos.js`,
`partials/videos_modal.html`): "..." menu, **Published videos** dialog with a
link field and kind, one row per video (thumbnail, title, kind, date, length,
Main tag) with Make main, Edit (title, kind, publish date, length in place)
and Unlink (asks first). An untitled video opens Edit straight after linking.
The main video's thumbnail sits beside the project name on the top bar, and on
the project tile with its title.

Not yet: offering to move the project to Learn when the main video is linked
waits for project stages (#161, #197), and recording the publish pack's
title, description and thumbnail waits for #172.

## Daily video stats (issue #203)

Kev chose (2026-12-09) public stats now and Google sign-in later: a sign-in
that reads YouTube Analytics needs Google's sensitive-scope verification for
the public site, and until then an app in testing mode is limited to listed
test users whose sign-in expires after 7 days. So #202 (connect a channel)
and #204 (retention) wait, and #203 works without a sign-in.

**Tables.** `video_stats` (migration `c6d2a9e4f1b7`): one row per published
video per day, unique on (video, day): views, watch minutes, average view
seconds and percent, likes, comments, subscribers gained, impressions,
click-through rate, and `source` (`youtube`, `manual`, `csv`). Every count is
a total up to that day; averages and click-through rate are for the video's
life up to that day. Unknown is null, never zero. `job_runs` (name, day,
unique) lets one worker claim a day's run of a job.

**Numbers in** (`app/services/video_stats.py`): `sync_public_stats` asks the
Data API (`videos?part=statistics`, 50 ids per call) for views, likes and
comments and only sets those fields, so typed numbers stay; a failed call
stores nothing and is logged. `daily_stats_loop` starts in the app's lifespan
when `YOUTUBE_API_KEY` is set and checks hourly; `run_daily_stats` claims the
day in `job_runs` (an insert, so with several workers one wins, #63) and
writes the outcome there. `parse_studio_csv` reads a Studio "Table data"
export by its column names: by date, the daily rows become running totals
(averages weighted by views, click-through rate by impressions); without
dates, the video's row (by a `Content` column) or the total row is stored on
the given day.

**API** (`app/api/videos.py`): `GET .../videos/{video}/stats` (days,
`milestones` at 24h, 7d and 28d after publishing, each the first day on or
up to two days after, and `can_fetch`); editors `PUT`/`DELETE
.../stats/{day}` (only the fields sent change), `POST .../stats/import`
(`{csv, day}`; future days dropped), `POST .../stats/refresh` (fetches
today's counts once, 409 without a key).

**UI** (`app/static/js/video_stats.js`): **Stats** on each video row in the
Published videos dialog opens a line of views by day (2px accent line,
crosshair and tooltip per day), the milestones table (rows nobody has are
left out), and for editors Fetch today's numbers, Import Studio CSV and a
typed-numbers form.

## Edit companion page (issue #208)

`/storyboards/{id}/companion` (`app/templates/companion.html`,
`app/static/js/companion.js`, `app/static/css/companion.css`) is a standalone
page (no app bar) for a 320 to 480px panel beside the edit. It reads the
project, `cards/hierarchy` and `comments` with the usual API, and reloads them
(debounced 300ms) on any message on the project's WebSocket other than pings,
presence and teleprompter cues.

**Time.** `buildShotTimeline` lays the shots end to end in scene order (a
shot without a duration counts as 3s, as on the project timeline);
`shotIndexAt` finds the shot under the playhead. `parseTimecode` accepts
seconds, m:ss, h:mm:ss and Final Cut's hh:mm:ss:ff (or `;` drop-frame), and
drops frames.

**Host interface.** `window.FilmColabCompanion`: `setPlayhead(seconds)` moves
the current shot without echoing a seek; `onSeek(callback)` is called when the
user picks a shot (buttons, arrow keys, typed time, Script or Timeline click),
and a `WKWebView` host also receives `{type: "seek", seconds}` through
`webkit.messageHandlers.filmcolab`; `setSequence(name)` shows the Final Cut
sequence name; `useToken(token)` signs in with a personal API token held in
memory (it replaces `getAuthToken`). `#token=` in the URL does the same and is
stripped with `history.replaceState`. Inside a `WKWebView` with no token, the
page shows "Waiting for Final Cut to sign in…" and posts `{type: "ready"}`;
in a browser with no token it goes to log in as other pages do.

**Sign-in on the socket.** `check_socket_access` in `app/api/websocket.py`
now accepts a personal API token (`fc_...`) as well as a login JWT, with the
same project access check; an unknown or revoked token closes with 4001.

**Tabs.** Script (the current scene's heading and shots, the current shot
outlined and scrolled into view, lines coloured by md2script kind with the
script tokens), Notes (scene, camera, length, timeline position, project
notes; #209 adds cast, props and locations), Timeline (shots by scene with
start times, current one marked; #210 adds following Final Cut), Comments
(open threads, those whose quote is in the current shot first; #211 adds
comments at a timecode). The chosen tab is kept in `localStorage`
(`filmcolab.companion.tab`). The project page's "..." menu has **Edit
companion**, which opens it in a 420px popup window.

## Stages and the workflow board (issue #197)

**Stage.** `storyboards.stage` (not null, default `script`; migration
`e2b7d5a9c3f1` puts existing projects in Script) holds one of eight stages,
`ProjectStage`/`STAGES` in `app/api/storyboard_schemas.py`: develop, script,
storyboard, rehearse, shoot, edit, publish, learn. #161's six stages plus Shoot
and Learn. `POST /api/storyboards` takes an optional `stage`.

**Log.** `project_stage_changes` (`app/models/stage.py`) records every move:
from, to, by whom, when; creating a project logs `None -> stage`.
`PUT /api/storyboards/{id}/stage` (owners and editors; same stage is a no-op)
and `GET /api/storyboards/{id}/stage-history` (anyone with access, oldest
first). `GET /api/storyboards?stage=` filters.

**Board.** `/workflow` (`workflow.html`, `workflow.js`, `workflow.css`), linked
as **Workflow** in the app bar. It loads up to 100 projects and the user's
folders, and draws one column per stage. Tiles: scene strip, name (link),
format tag, "Publish by", shots and running time. Owners' and editors' tiles
are draggable (HTML5 drag and drop onto a column) and have a **Move to** menu
listing the other stages; a move updates the board at once and goes back with
a message if the API refuses. Filters: folder (with nested folders, and
Shared with me), format, series. Below 768px the columns stack into a list and
empty stages are hidden. Progress shows shots and running time, or "n of m
shots filmed" once shot status (#199) has any filmed.

**Archiving from the board.** The tile's "..." menu has Archive (owners;
Unarchive when archived) after Move to, using the existing
`POST /api/storyboards/{id}/archive` and `/unarchive`. A **Show archived**
switch reloads the board with `include_archived=true`; archived tiles are
dimmed, tagged Archived and can't be dragged. No schema change.

## Shot status and the shoot list (issue #199)

**Status.** `cards.shot_status` (`planned`, `filmed`, `edited`; not null,
default `planned`) and `cards.shoot_note` (text, up to 2000 characters),
migration `f4c1e8b6a2d9`. `PUT /api/storyboards/{id}/cards/{card_id}` takes
both; an empty note is stored as null. Both are in `CardResponse`, the
hierarchy response and the `card_updated` WebSocket message. The project list
adds `shots_filmed` and `shots_edited` (edited counts as filmed).

**Project page.** A filmed or edited shot gets a small badge on its card (the
note is its tooltip); the card menu has **Mark as ...** for the other two
statuses. Scene markers add "· 2 of 3 filmed" and the status bar adds
", 1 of 3 filmed" once anything is filmed. The **...** menu links to the shoot
list.

**Shoot list.** `/storyboards/{id}/shoot` (`shoot.html`, `shoot.js`,
`shoot.css`), built for a phone on set: every shot numbered scene.shot, with
its camera direction, length, script lines, cast and props (from the shot
list API). One 44px tap target toggles planned and filmed; a note field per
shot saves on change. Group by scene or by location (the place in the scene
heading, so INT. WORKSHOP - DAY and - NIGHT share one group); hide filmed.
Both choices are kept under `filmcolab.shoot`. Saves are optimistic and go
back with a message on failure. Other people's changes arrive over the
WebSocket and reload the list, waiting while a note is being typed. Viewers
can read but not mark.

**Exports.** FCPXML: a planned shot keeps a plain marker; a filmed shot's
marker is an open to-do (`completed="0"`), an edited one a done to-do
(`completed="1"`), with the note. The shot list (JSON, HTML, CSV) gains a
Status column and the note.

## Workflow map per video (issue #198)

**Template.** `workflow_templates` holds a user's own steps as JSON
(`key`, `name`, `stage`, `kind` human or agent, `auto`, `page`); without a row
the user gets `DEFAULT_STEPS` in `app/services/workflow_steps.py`: the dagney
agent steps (research, outline, draft, titles, YouTube thumbnail,
description, blog, social, newsletter) plus the presenter's steps (finish the
script, check shots, read-through, film, send to Final Cut Pro, edit, upload,
review results). The agent step names are a best guess until #164 stores real
pipeline runs. `GET/PUT/DELETE /api/workflow-template`; a saved step keeps its
key, and with it `auto` and `page`; new steps get a key from the name.
Edited from **Steps** on the workflow board (`workflow_template.js`), grouped
by stage: rename, You or Agent, up and down within a stage, add, remove, or
go back to the default.

**Project steps.** `project_steps` is copied from the owner's template when a
project is created (older projects: when first opened), so later template
edits leave it alone. Status `todo`, `running`, `waiting` (for you), `done`,
`skipped`; finishing records `done_by` (`actor_name`: an API token's name
when #200 sets one, else the username) and `completed_at`.
`GET /api/storyboards/{id}/steps` (anyone with access) returns the steps shown,
`done`, `total` and `agent_steps_hidden`: agent steps stay hidden until any
agent step leaves To do, so with no AI connected the map shows only the human
steps. `PUT .../steps/{step_id}` (editors and owners) sets status, `output_url`
(https:// or a /path) and `note`. The project list adds `steps_done` and
`steps_total` for the board tile, which links to the map.

**Steps that complete themselves** (`auto`, done by "FilmColab", only while
open, so a skipped step stays skipped): `all_shots_filmed` and
`video_linked` are checked when the steps are read; `fcpxml_exported` when an
owner or editor exports FCPXML (which now writes `export_history`);
`read_through` when the signed-in teleprompter driver reaches the end
(`POST .../steps/read-through`).

**Map.** `/storyboards/{id}/workflow` (`workflow_map.html`,
`workflow_map.js`, `workflow_map.css`), linked from the project's "..." menu
and the board tile. Stages with steps run left to right (stacked on phones),
the current stage marked Now. Each step: a 44px tick (done / reopen), name,
an Agent tag, "Done by kev · Dec 9, 2026", the note, and a link to its result
or the page it happens on (`#videos` opens the videos dialog). The "..." menu
sets the other statuses and adds or removes the link and note. The map
reloads when the tab comes back into view. #166's pipeline graph is not built
yet, so the map has its own simple layout.

## MCP tools for stage, steps and shot status (issue #200)

New MCP tools in `app/mcp_server/server.py`: `get_workflow` (stage, stage
history, all steps), `set_stage`, `list_steps`, `update_step` (by id or key;
an unknown key lists the keys) and `set_shot_status`; `update_storyboard`
already sets the project attributes (#196). They call the REST endpoints from
#197, #198 and #199; `GET .../steps` gains `include_hidden` so an agent sees
the agent steps the map hides. `user_for_api_token` sets
`user.api_token_name`, and `actor_name()` credits a step finished with a token
to the token's name. The server instructions tell agents to report progress.
`docs/mcp.rst` has a sample prompt that walks a video through the stages.

## Production notes for the current shot (issue #209)

**Notes in the script.** A `// Note: ...` line under a shot now stays in the
shot's `markdown_content` (both parsers: `parse_editor_cards` in
`app/services/script_parser.py` and `parseMarkdownToScenes` in
`storyboard_detail.js`), so it survives the cards-to-markdown round trip and
shows in the editor. Other `//` comments are still dropped; a note directly
under a scene heading is dropped too. Comment lines no longer count towards a
shot's estimated length (`calculate_duration`, `calculateDuration`).
`shot_notes()` and `without_comments()` read them.

**Companion Notes tab.** For the shot under the playhead: shot, scene,
camera, length, timing, cast, props and locations (from
`/api/lists/storyboards/{id}/shots?format=json`), the shot's notes plus its
shoot note, and the note cards in its scene (note cards no longer take time
on the companion timeline). Owners and editors add a note, saved with
`PUT .../cards/{id}` as a `// Note:` line. Project notes are listed line by
line with a search box. A note being typed survives the playhead moving.

**FCPXML.** Each clip's note gains `Note:` lines, `From the shoot:`, `Cast:`,
`Props:` and `Locations:`, and its `Script:` preview leaves comments out.
The shoot list shows notes under the script lines.

## Companion timeline that follows Final Cut (issue #210)

The companion's Timeline tab draws a strip with one button per shot,
`flex-grow` set from its length (by script, so templates keep no inline
styles), coloured with the scene colour classes and solid once filmed or
edited; the current block is outlined and a playhead line is placed at
`playhead / total` (`placeStripPlayhead`, also called from `renderTime`, so
it follows `setPlayhead` from the host without a redraw). A click calls
`seekToShot`, which reaches Final Cut through `onSeek` and the
`webkit.messageHandlers.filmcolab` seek message (#208). Scenes show their
planned length; planned against actual waits for FCPXML import (#154), and
the tab says so. Each row has the shot's status: a select for owners and
editors (`setCompanionShotStatus`, optimistic, back with a message on
refusal), text for viewers. #170's timeline component is not built, so the
strip is the companion's own.

## Title and thumbnail changes (issue #207)

**Table.** `video_changes` (migration `d9e3b5f2a8c1`, after `e7b3c5d9a1f2`):
video, day, field (`title` or `thumbnail`), before, after, source (`youtube`
or `manual`), note, created by. `published_videos.thumbnail_hash` holds a
SHA-256 of the small thumbnail (`i.ytimg.com/vi/<id>/mqdefault.jpg`), because
a thumbnail's URL stays the same when the image changes.

**Found at the sync.** The daily Data API call asks for `statistics,snippet`
(still one quota unit per 50 videos) and the thumbnail images are fetched
(no quota). `note_changes` logs a title that differs from the stored one and
a thumbnail whose hash differs, then stores the current title and hash; the
first sync only records them. Logging a thumbnail by hand clears the hash, so
the next sync doesn't log it again.

**By hand.** `POST .../videos/{video}/changes` (`field`, `after`, `day`,
`note`; editors) sets the video's title, or thumbnail link when one is given;
`DELETE .../changes/{id}` removes the record only. The stats response has
`changes` with views a day in the week before and after (`change_effect`,
from the first and last stored totals in each window).

**UI.** Numbered dashed lines on the views chart, a numbered list under the
milestones, and a "Log a title or thumbnail change" form for editors.
Choosing a design from the thumbnail studio waits for #171.

## Channel learnings for agents (issue #206)

`build_learnings` (`app/services/performance.py`) turns the dashboard data
into `data`: published and measured counts, `enough_data` (five or more with
views at 28 days), the channel median, groups by format, length band and
hook style with medians, sample sizes and `vs_channel` (groups of two or
more only), the top three videos, and `drop_off_points: null` with a note
(retention needs #204). `learnings_text` writes it as plain text, naming
best and weakest only when there is enough data and saying so otherwise.

`channel_learnings` (migration `e4a7c1d9b3f6`, one row per user) holds the
user's own wording. `GET /api/performance/learnings` returns `text` (the
wording, or the summary), `edited`, `edited_at`, `generated_text` and `data`;
`PUT` saves wording, `DELETE` goes back to the summary. MCP:
`get_channel_learnings` and `get_video_stats` (main video, stats, changes).
The Performance page shows the text in an editable box. The agent pipeline
(#165) is not built, so agents get the learnings over MCP; the outline agent
in `.claude/agents/` is told to read them first.

## Performance dashboard (issue #205)

`/performance` (`performance.html`, `performance.js`, `performance.css`; a
**Performance** link in the top bar) compares the main videos of every
project the user owns or collaborates on (archived included).

**API** (`app/api/performance.py`, `app/services/performance.py`):
`GET /api/performance?group=format|series|tag|length|hook&metric=views_7d|
views_28d|avg_view_percent|ctr_percent|subscribers_gained` returns `videos`
(project, video, format, series, tags, hook, length from the video or the
target, publish date, views at 7 and 28 days from `milestones`, latest views,
average viewed, CTR and subscribers) and `groups` (videos, measured, median,
`vs_channel`, `too_few` under `MIN_GROUP_SIZE` = 5). Tags put a video in each
of its tags' groups. Length bands: under 5, 5 to 10, 10 to 20, 20 min and
over. Two queries (videos, then their stats) whatever the number of projects.
`GET /api/performance/export.csv` is the table as CSV.

**Page.** Horizontal bars (accent; grey when too few) with the channel median
as a dashed line on each row, the value and "1.4× channel" beside it, and the
group size under it; widths are set by script so the template has no inline
styles. The table sorts by any heading (`aria-sort`; unknown values last).
The grouping, measure and sort are kept in `localStorage`
(`filmcolab.performance`). Retention by scene waits for #204.

## Comments at the playhead (issue #211)

**Model.** `comments` gains `card_id` (FK cards, `SET NULL`, indexed),
`offset_seconds` (into that shot), `sequence_seconds` (in the Final Cut
sequence) and `sequence_name` (migration `b3e8f1a6c2d4`). A thread with
`sequence_seconds` set is *timed*. Timed threads need an owner or editor and
a card in the project (404 otherwise); replies never carry these fields.
This is not the video anchor of epic #252: that pins to frames of an
uploaded cut, and the companion has no cut, only Final Cut's playhead, so
times are seconds on the plan's timeline (shot starts from the companion's
`buildShotTimeline`).

**API.** `POST /api/storyboards/{id}/comments` takes the four fields;
`GET .../comments/markers.fcpxml?ids=` returns the open timed threads as an
FCPXML 1.10 file (`comment_markers_fcpxml`): one gap "FilmColab comments"
in an event "<title> comments", with a to-do marker (`completed="0"`,
value `author: text`, full text in the note) at each time. 404 when there
are none. Every change to a comment broadcasts `comments_changed`, which
the project page (`loadComments`) and the companion (reload) follow.

**Companion.** The Comments tab has the form for editors (label follows the
playhead), timed threads in time order with a timecode button (`seekTo`),
the one on the current shot outlined, replies, a reply field and Resolve.
**Markers for Final Cut** fetches the file and posts
`{type: 'markers', name, fcpxml}` to the extension, or downloads it in a
browser. Timed rows are draggable (plain text `0:10 sam: text`); dropping
onto Final Cut's timeline itself needs the extension (#150). The project
page shows "At 1:07 · <shot>" for a timed thread.

# Client video reviewer (epic #252)

**Cuts (#236).** A cut is a video uploaded to a project (`cuts` table). The
browser starts an upload with `POST /api/storyboards/{id}/cuts` (name and
size), then sends the file in chunks of `CUT_CHUNK_SIZE` (50 MB, under the
100 MB request limit of Cloudflare tunnels) with
`PUT /api/cuts/{id}/chunks?offset=N`. A chunk must start at the cut's
`received_bytes`; otherwise the answer is 409 with `received_bytes`, so a
dropped upload carries on from there. The page remembers which cut a file
belongs to in `localStorage` (`fc-cut-uploads`, keyed by project, name, size
and date), so picking the same file again resumes it.

When the last byte arrives the cut is `processing` and goes to one background
thread (`app/services/cut_processing.py`), never the request loop, because the
app runs one uvicorn worker. ffprobe reads the frame rate (as a fraction, such
as 30000/1001), frame count, size and start timecode (from the timecode track
or tags, else 00:00:00:00). ffmpeg then makes an H.264/AAC MP4 proxy at the
source frame rate and at most 1080 lines, with `+faststart`, writing progress to
the cut; a poster JPEG at 10% of the length; and a filmstrip JPEG, one row of
up to 100 frames 160px wide spaced `filmstrip_interval` seconds apart. Cuts
left `processing` when the app stopped are queued again at start-up. A file
ffmpeg can't read is marked `failed` with a message to show.

Files go to the media storage (`app/services/media_storage.py`) under
`projects/{project}/cuts/{cut}/`: the uploads volume by default, or an S3
bucket such as Cloudflare R2 with `MEDIA_STORAGE=s3`. Media URLs
(`/api/cuts/{id}/media/proxy|poster|filmstrip`) carry a media token, a JWT
scoped to one cut for `MEDIA_URL_HOURS`, because `<video>` can't send an
Authorization header; full API endpoints refuse it. Local files are served
with range requests; with a bucket the app redirects to a presigned URL, so
the video comes straight from the bucket.

Owners and editors upload, rename and delete cuts; viewers can list and play
them. The page is `/storyboards/{id}/cuts`, linked as **Cuts** on the
project's bar.

**Review links (#237).** A review link (`review_links`) opens one cut for
people without an account. Its 43-character token is the credential, made
the same way as account invitations in PR #140. Owners and editors make links
from **Share for review** on a ready cut, with a label, an expiry (7, 30 or
90 days, or none), and a password (bcrypt, like account passwords), and can
copy, email (when SMTP is set) or turn off each one. Turning a link off keeps
its notes.

`/review/{token}` is the guest page. `GET /api/review/{token}` shows only the
cut's title and whether a password is needed until the guest joins with
`POST /api/review/{token}/join` (name, email, password). That makes or
updates a `guest_reviewers` row for the link (one per email) and sets the
`fc_review_{link id}` cookie (HttpOnly, SameSite=Lax, Secure on https) holding
its session token. After that the same GET returns the cut with media URLs.
`get_guest_reviewer` in `app/api/review_links.py` is the dependency for later
guest endpoints. It answers 404 for an unknown token, 410 with a message for
a turned-off or expired link, and 401 without the cookie. A guest has no
login token, so every other API refuses them. Because the link is the
credential, anyone with it who types a reviewer's email takes over that
reviewer's session on that link. Guest endpoints are rate limited per client
address in process memory (`app/services/rate_limit.py`): 120 a minute, and
10 joins a minute against password guessing.

**Review player (#238).** `app/static/js/review_player.js` is one module
for the client page (`/review/{token}`) and the editor's cut page
(`/cuts/{id}`, linked from each ready cut). `createReviewPlayer(container,
cut)` builds the video, scrub bar and control bar from the cut's API
response and returns an object with `frame`, `seekToFrame`, `pause`,
`on('frame', fn)`, `scrubMarks` (a layer on the scrub bar for #239's notes)
and `destroy`.

Frames count from 0 at the start of the proxy, which has the source's frame
rate, so frame N of the proxy is frame N of the original. The frame on
screen is `floor(currentTime × fps)`, and seeking goes to the middle of a
frame. Pausing settles on a whole frame. Timecode adds the file's start
timecode and is drop-frame when that timecode has a ";" (2 frames a minute
at 29.97, 4 at 59.94, none every tenth minute). Keys: Space play/pause, K
pause, L forward and faster (1, 2, 4, 8×), J backwards and faster (browsers
can't play backwards, so the player steps back on a timer with the sound
off), Left/Right or , and . one frame, Shift with an arrow one second,
Home/End, F full screen, M mute. Keys are ignored while typing in a field.
Hovering the scrub bar with a mouse shows the filmstrip tile for that time
(`floor(seconds / filmstrip_interval)`) and its timecode; on touch, dragging
shows it. Below 768px buttons are 44px and the volume slider is hidden (#227).

**Notes on a cut and the video anchor (#239).** A note (`video_notes`) is
pinned by the *video anchor*: `cut_id`, `start_frame` and `end_frame`,
frames from 0 at the start of the cut at its own frame rate, with
`end_frame` inclusive or null for a single frame (a range of one frame is
saved as a frame note). Timecode is never stored: it is the cut's start
timecode plus the frame, so it can't drift. `VideoAnchor` in
`app/api/video_note_schemas.py` validates it; anything else pinned to a
moment in a cut (the Final Cut companion's playhead comments in #211,
markers in #241) should use the same three fields.

A note has a type (`general`, `blur`, `cut`, `audio`, `colour`, `text`), each
with an icon and one of the scene colours, and an author: a project member
(`user_id`) or a guest reviewer (`guest_reviewer_id`), with the name and
email copied onto the note so it keeps its author if the reviewer row goes.
Members use `/api/cuts/{id}/notes` (anyone on the project can read and add;
the author, an owner or an editor can delete). Guests use
`/api/review/{token}/notes` through `get_guest_reviewer`: they see every
note on the cut with names but no emails, and delete only their own. A
turned-off link stops a guest adding notes but keeps what they wrote.

`app/static/js/video_notes.js` draws the composer, the list and the scrub
bar marks beside the player on both pages. C pauses and puts the cursor in
the note box; I and O set in and out points, and with either set the note
covers the range between them (or between the point and the playhead).
Ctrl or Cmd+Enter adds the note. The list is in time order, the notes under
the playhead are highlighted, and clicking one pauses on its first frame.

**Replies, done / won't do and live notes (#243).** A reply is a
`video_notes` row with `parent_id` set to its thread's first note (a reply
to a reply joins the same thread); it copies the thread's anchor and is
listed only inside its thread. Owners and editors set `resolution` (done or
wont_do) with `resolved_at` and `resolved_by`, or reopen (all cleared);
the API returns `status` (open, done, wont_do). Resolving or reopening also
clears `confirmed_at`/`confirmed_by`, which #272 uses for the client's
"Looks good". Members reply at `/api/video-notes/{id}/replies`, guests at
`/api/review/{token}/notes/{id}/replies`; both return the whole thread.
Live updates: `app/services/notes_live.py` keeps a room per cut. Members join
at `/ws/cuts/{id}/notes?token=` (checked like the storyboard socket), guests
at `/ws/review/{token}/notes` with their link cookie. Every note change sends
`{"type": "notes_changed"}` and each page reloads through its own API, so
guests never receive members-only fields. `watchNotes()` in `video_notes.js`
debounces, pings every 25s and reconnects with a growing wait (not after a
4xxx refusal). The notes list filters by status (open by default) and keeps
a half-written reply across reloads.

**Notes on the picture.** A note may point at a spot on the frame:
`video_notes.pos_x` and `pos_y`, fractions of the picture's width and height
from the top left (0 to 1, both or neither; `FramePoint` in
`video_note_schemas.py`), so they hold at any player size and in full screen.
The player fits the picture inside its box both ways (`fittedRect`), exposes
`pictureRect()`, `pointOnPicture(event)`, a `frameLayer` over the picture and
`setScreenClick(fn)`. `video_notes.js` takes clicks on the paused picture:
a click while playing pauses, a click on the picture opens a callout form
there (types, text, Enter adds), and a click on the black bars beside it plays
or closes the form. Notes with a point show as a pin and bubble when the
player is paused on a frame they cover; moving to another frame closes an
unsent callout. Single-frame notes are drop-shaped markers above the scrub
track. Review links call their optional password a passcode in the UI, with
a six-digit "Make one" button (the API field stays `password`).

**Scene chapters on a cut (part of #250).** The project's scenes show as
chapters on the editor's cut page (`/cuts/{id}`), never on a guest's review
page, since scene names are project data. `app/services/cut_chapters.py`
works them out: every scene of the cut's project in storyboard order, each
planned as long as the timeline shows it (`max(scene.duration or 5, sum of
its shots' duration or 3)`, as in `storyboard_detail.js`), stretched or
squeezed to the cut's frames. A scene placed by hand (`cut_scene_markers`:
`cut_id`, `card_id`, `start_frame`, one per scene per cut) overrides the
estimate. Chapters are sorted by start (storyboard order on a tie), each ends
the frame before the next starts, and colour is `index % 8 + 1`, the scene
colour. `GET /api/cuts/{id}/chapters` is for anyone on the project;
`PUT`/`DELETE /api/cuts/{id}/chapters/{scene id}` (owners and editors) place a
scene at a frame or send it back to its estimate, and return every chapter,
because placing one moves its neighbours' ends.

`app/static/js/cut_chapters.js` draws the band in the player's
`scrubChapters` layer (separate from `scrubMarks`, which notes redraw),
names the scene on the hover preview through `player.setFrameLabel`, lists
the scenes with Start here and Reset, and jumps with [ and ]. Notes take a
`sceneAt(frame)` option and show the scene each one starts in. Still to do
for #250: shots on the scrub bar, notes per shot on the storyboard page, and
reading scene starts from Final Cut's metadata (#144).

**Notes as Final Cut markers.** On the scrub bar every note thread is a
marker whatever the list's filter, in Final Cut's colours from
`--fc-color-marker-*` tokens (`MARKER_KINDS` in `video_notes.js`: open is
`todo`, done is `done`, won't do is `standard`); chapters get an orange
`marker-chapter` pin. Pointing at a marker shows the note in one
`.marker-pop` bubble in the scrub (it hides the frame preview through
`.is-showing-marker`); a touch or pen tap shows it first and a second tap on
the same marker goes to the note. `app/services/fcpxml_markers.py` writes the same notes
as FCPXML 1.10 (`GET /api/cuts/{id}/notes/fcpxml`, members only, 409 until
the cut is ready): a project holding one asset clip of the cut, at its own
frame rate and start timecode (drop-frame aware), with `<marker
completed="0|1">` per note (no `completed` for won't do), the range as its
duration, replies in `note`, and `<chapter-marker>` per scene. The clip's
media-rep is `file:///<original file name>`, so Final Cut asks to relink on
import. #211 (playhead comments) and the #149 workflow extension should reuse
`note_marker` rather than write their own; live sync into an open Final Cut
project waits for #149.


# The script markdown is the source of truth (epic #303)

Comments typed in the script disappeared after a reload (#294): the editor
never stored the markdown. It turned it into scene and shot cards and, on the
next load, rebuilt the text from the cards, so any line without a card field
(plain `//` comments, extra front matter, text under a scene heading) was lost.

- `storyboards.script_markdown` holds the script exactly as typed (#295).
  `PUT /api/script/storyboards/{id}/markdown` stores it first, then syncs the
  cards (`write_script` in `app/services/script_sync.py`), so the text is kept
  even if the card sync fails, for example at the plan's card limit. `GET`
  returns it, or for a project not saved since, the script built from cards.
- The editor saves with that one request a second after typing stops (#297),
  instead of a request per changed card, and loads the stored script.
- Card changes made elsewhere (storyboard pane, card dialog, drag and drop, the
  API) call `merge_card_changes` after they commit (#296).
  `merge_cards_into_script` (`app/services/script_store.py`) splits the script
  into a block per card, lines up the blocks with the cards with difflib, keeps
  unchanged and moved blocks byte for byte, rewrites changed cards keeping
  their `//` comments, adds new ones in place and drops deleted ones. Saves
  from the editor run inside `writing_script()` so they skip the merge.
- Every keystroke is copied to `localStorage` (`script_drafts.js`, #298) and
  cleared once the server has the same text. On load a draft that differs is
  offered back; leaving the page with a save still pending asks first.
- Undo and Redo (#299) use the page's own history, `ScriptHistory` in
  `script_history.js`, because the browser's is lost whenever the page sets
  the text, as it does when another person's change arrives. Each edit is kept
  as a splice (position, text removed, text put in); typing without a pause or
  a new line is one step. A change from the server goes through `rebase`,
  which moves your edits after it and drops any edit it overlaps along with
  older ones, and clears redo. Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and the browser's
  Edit menu (`beforeinput` historyUndo/historyRedo) all go through it.
- A script with no scenes or shots left is not sent over one that has cards,
  so clearing the editor by mistake cannot delete every card and its pictures.

Still to do: script versions (#300), building the panes from the markdown in
the browser (#301) and pointing exports, teleprompter and MCP at the stored
script (#302).

## Storyboard drawn from the script (issue #301)

- `write_script` matches cards to the script by content (`align_cards` in
  `script_store.py`: difflib runs, then moved cards, then changed cards of the
  same kind), so a card keeps its id, picture, status and comments when scenes
  are typed above it. New cards are created, positions and parents are set in
  one pass (`_put_in_order`), and missing cards are deleted; a deleted scene
  takes the shots still under it.
- `script_cards.js` draws the storyboard from the editor's text:
  `scenesFromScript` matches parsed cards to the last card records with the
  same rules (`alignCardKeys`) and overlays the text's fields. Cards the server
  has not made yet are drawn with `is-pending` and can't be pressed. The page
  redraws 250 ms after typing (`renderFromScript`), and `loadCards` loads the
  script before drawing.
- Adding a scene or shot, renaming in place and saving the card editor go
  through `editScript`: the text is split into a block per card
  (`splitScriptGroups`), changed (`renameSceneBlock`, `renameShotBlock`,
  `rewriteBlock` keep the block's comments), joined back and saved in one
  request. A picture change in the card editor is still a card PUT.
- Deletes (with Undo) and drag and drop still use the card API, so Undo can
  bring a card back with its picture; the server merges the change into the
  script, and the page saves any pending typing first (`flushScriptSave`) and
  then loads the merged script (`updateMarkdownFromCards({ force: true })`).

## Script versions (issue #300)

- `script_versions` holds earlier scripts; `storyboards.script_saved_by` and
  `script_saved_at` say who saved the current one and when.
- Every write goes through `save_script` (`app/services/script_versions.py`):
  the script it replaces is kept as a version when the newest version is more
  than five minutes old (`VERSION_GAP`), so a burst of typing makes one
  version. Only the newest 50 are kept
  (`VERSION_LIMIT`).
- `GET /api/script/storyboards/{id}/versions` lists them without text,
  `GET .../versions/{vid}` returns one, and `POST .../versions/{vid}/restore`
  writes it back through `write_script` with `keep_version=True`, so the script
  it replaces is always kept and cards are matched as for any save.
- `script_versions.js` shows a version as a line diff against the editor
  (`diffScriptLines`) and puts it back with `replaceWholeScript`, so Undo in
  the editor takes the restore back.

## Readers of the script (issue #302)

- `POST /api/script/storyboards/{id}/render` renders the stored script
  (`storyboard_markdown`) instead of rebuilding one from cards.
- The JSON export carries the script under `script`, and
  `GET /api/export/storyboards/{id}/markdown` downloads it as a `.md` file.
  Export, Script (.md) on the project page builds the file in the browser from
  the editor's text, so it includes typing that has not saved.
- Renaming a project rewrites the script's first-line `// Title:`
  (`with_script_title`).
- Final Cut Pro, the teleprompter, the edit companion and the lists need card
  ids and stay on the cards, which every save keeps in step with the script.
- The MCP `get_script`/`set_script` already go through the stored script; their
  descriptions now say the script is kept as written and cards are matched by
  content.

## Stage bar and next step (issue #331)

- `partials/stage_bar.html` is included through base.html's `stage_bar` block
  on the project page, shoot list, cuts and workflow map; each route passes
  `stage_page`. `stage_bar.js` draws it from `GET /api/storyboards/{id}/steps`,
  which now also returns `shots_total` and `shots_filmed`
  (`workflow_steps.shot_counts`).
- Stages shown: script to learn (develop is agent work and stays on the map). A
  stage is done when all its visible steps are finished; the current stage is
  the stage of the first unfinished human step, which is also the step the Next
  button names. Agent steps never drive the button.
- Links under the project use a hash for places on the project page
  (`#script`, `#storyboard`, `#videos`, `#stats`, `#export-fcpxml`);
  `openProjectPlace` in storyboard_detail.js opens them, on load or without a
  reload when clicked there. Edit opens the companion in its popup window.
- The bar refreshes after an FCPXML export, linking a video, marking a shot on
  the shoot list, changing a step on the map, and when the tab becomes visible
  again (back from the teleprompter).
- The project "..." menu keeps Edit details, Archive and Delete; collaborators
  see no menu on a wide window. Performance leaves the project page's top bar.
  (Changed by #371 below: the menu now holds every tool.)
- Known gap: the workflow map's "Now" marker and the board still follow the
  project's stage field, which is moved by hand, while the bar follows the
  steps.

## Writing style and shot kinds (issue #325)

- `storyboards.writing_style` and `users.writing_style` (migration
  d4a8e2f6b1c9), each `film`, `youtube` or NULL.
  `Storyboard.effective_writing_style` (services/writing_style.py) is the
  project's, else the owner's, else told from the script: any `###` heading
  starting INT., EXT. or I/E. means film. Sent as `effective_writing_style` on
  every storyboard response; `PUT /api/auth/me` takes `writing_style`, where
  `auto` clears it.
- The style changes words only: `YOUTUBE_SLASH_COMMANDS` in slash_menu.js,
  `applyWritingStyle()` in storyboard_detail.js swaps `data-youtube-text`,
  `-title` and `-placeholder`, and shows the `[data-writing]` help block.
  New sections are "New section" with a TALKING HEAD shot.
- Shot kind is read from `camera_direction`, not stored separately:
  services/shot_kinds.py and static/js/shot_kinds.js share
  tests/fixtures/shot_kinds.json. Creator kinds (talking_head,
  screen_recording, broll, top_down) match whole words before the film
  framings, so `TOP DOWN` is no longer a high angle. `CLOSE ON` is now a
  close-up. Card responses carry a computed `shot_kind`.
- Each creator kind has a placeholder picture and thumbnail editor defaults.
  FCPXML adds a `<keyword>` with the kind's label on each shot's gap and
  "Kind:", "B-roll:" and "On screen:" lines in its note.
- `// B-roll:` and `// On screen:` lines stay in their shot's text like
  `// Note:` (parser, script_store `kept_comments`, script_cards
  `blockComments`), and take no time.

## Creator lists (issue #327)

- services/creator_lists.py reads the stored script (`storyboard_markdown`) on
  every request: B-roll (`! B-ROLL` shots, `// B-roll:` cues with the last
  spoken line before them, else the shot's first), screen recordings, graphics
  (`// On screen:` cues, GRAPHIC/TITLE CARD/LOWER THIRD shots) and parts and
  links (`// Part:`, `// Link:`, `[name](url)`, deduplicated).
- `GET /api/lists/storyboards/{id}/{broll|screen|graphics|links}` with
  format html, json, csv or text (links only, the description text). The route
  is declared after the crew lists so their fixed paths match first.
- Ticks are kept in localStorage (`filmcolab.listTicks.<project>.<list>`),
  keyed by name, URL and shot number; there is no table. A showing list
  reloads after each script save and when the Lists tab opens.
- The list chooser has two optgroups; YouTube style puts "For a creator"
  first. The YouTube slash menu gains "Part or link".
- Open: this list is meant to feed the publish pack in #172.

## Characters from the script (issues #328 and #355)

- Rules in services/script_characters.py and static/js/script_characters.js,
  tested from tests/fixtures/script_characters.json (includes the film sample
  from the script breakdown research): `@` cues (with words spoken), inline
  `@mentions`, and in the Film style capitals runs in action lines, minus
  `NOT_PEOPLE` and words of three letters or fewer that no cue or existing
  character uses. Keys are capitals without bracketed extensions.
- services/character_sync.py runs after every `write_script` (editor, MCP,
  templates, restoring a version): adds `from_script` characters, removes
  `from_script` ones the script no longer names. Editing, renaming or merging
  clears `from_script`. Renaming keeps the old name in `aliases`.
- `POST .../characters/{id}/merge {into_id}` moves names to `aliases`, moves
  card_cast rows (no duplicates) and deletes the source. Deleting a character
  adds its keys to `storyboards.dismissed_characters`; capitals finds skip
  those, `@` cues do not. Migration e6b9c3d7a2f4.
- The tab counts shots and speaking time on the page with the same rules; the
  old "Find @mentions" button and `harvestCharacters` are gone.
- The page no longer writes or reads a `// Resources:` block of `// @NAME`
  lines in the script: it fought the save sync (it deleted characters missing
  from the block and split two-word names). An existing block stays in the
  script as ordinary comments.
- For the script breakdown epic (#368): the props and parts scan (#356 to #359)
  can reuse `find_characters` to keep people out of the props list.


## Stages in the top bar, views and one tools menu (issues #370, #371, epic #381)

- The stage bar is no longer a bar of its own: base.html renders the
  `stage_bar` block inside the top bar, between the page's context and its
  tools. The stages are a segmented switch (`.stage-bar-stages`); `.here` is
  the place you are (the pressed segment) and `aria-current="step"` is the
  stage of the next step (a dot). `stageBarHere` takes the place from
  `data-page`, or on the project page from `data-view`, which
  `setStageBarView` sets.
- The Next button is a split button: its arrow opens a menu with the steps
  count, which links to the workflow map (`#stage-bar-map`).
- Below 1200px the switch is `#stage-bar-chip`, which names the place and
  opens the same list as a menu (`.stage-bar.open`); Escape or a press
  elsewhere closes it. Below 768px the stages and Next wrap to a second row.
- Project page views: `showProjectView('script' | 'storyboard')` in
  storyboard_detail.js sets `data-project-view` on `.workspace` and saves it
  under `filmcolab.view.<project id>` in localStorage. `openProjectPlace`
  calls it for `#script` and `#storyboard`. In the storyboard view the CSS
  hides the script's header and editor, the status line shows "Script" and a
  **Show the script** button, the sheet's grid row is `1fr` and the sheet
  cannot be dragged (`sheetIsFull`). A press on a shot does not jump to the
  script there (`scriptIsOnShow`).
- Tools (#371): the bar has no tool buttons. Share, Teleprompter, Cuts, the
  three exports, the timeline switch (`#timeline-toggle-btn`, whose label says
  what a press does) and the owner's Edit details, Archive and Delete are items
  of the one "..." menu. The old Script toggle and `toggleEditorPane` are gone.
- The "Live" status is hidden while `activeUserCount` is 1; Offline and a
  refusal always show.
- Still to come in epic #381: the script header (#373), fewer sheet tabs (#374), quieter cards
  (#375), the outline (#393) and the phone pass (#380).


## The script without a header (issue #373, epic #381)

- The editor pane has no `.editor-header`: a visually hidden `<h2>` names it
  for screen readers. Script history and the "?" format hint are
  `.status-bar-tool` buttons at the end of the status line (the hint is a
  `dropup`). Undo and Redo (`#script-undo`, `#script-redo`) are items in the
  project tools menu and stay on Ctrl/Cmd+Z.
- The status line's live region is now `.status-bar-live` (the message and the
  counts), so the buttons beside it are not read out with every change.
- The script is a centred column: `.editor-highlight-wrapper` sets
  `--script-column` (46rem, about 80 characters) and `--script-gutter`, and
  the textarea and `.editor-highlight` both take their side padding from the
  gutter, which keeps the two layers on the same lines. Below the column's
  width the gutter is the old 1rem.


## The filmstrip (issue #372, epic #381)

Kev chose on 2026-12-13 to replace the timeline band outright, not to keep it
as an option.

- `#filmstrip` (`nav.filmstrip`) is a grid item in the sheet's body row. It
  shows only while `.workspace` has `data-sheet="min"` and is not in the
  Storyboard view, at 768px and wider; `.cards-pane` and `.side-panel` are
  hidden then. Folding with a panel tab open returns to the Storyboard tab
  (`setSheetSize`), since the row is the storyboard.
- The sheet's lowest stop is its bar plus `SHEET_FILMSTRIP_PX` (100px):
  `sheetFoldedPx()` feeds `sheetSnaps`. A phone keeps the bar alone.
- `renderFilmstrip()` draws a `.filmstrip-group` per section (name, time from
  `getSceneDuration`, scene colour) and a `.filmstrip-shot` button per shot
  with the same picture as its card. It runs after every load and editor sync
  and keeps the row's scroll position.
- A press calls `showFilmstripShot` / `showFilmstripScene`: `movePlayhead` to
  the card's heading (an open teleprompter follows) and the script scrolls to
  it. `updateStoryboardShotHighlight` outlines the playhead's picture
  (`playhead-current`, `aria-current`) and scrolls the row to it while folded.
- Gone: `#mini-timeline`, the ruler and its overlapping end labels, the five
  zoom buttons, `timelineZoom`, the Timeline item in the tools menu, the
  sheet bar's timeline button, the `filmcolab.workspace` preference, the
  draggable marker and `cueAtTimelineSeconds`.
- Back as a rail (Kev, 2026-12-13: "I miss the timeline"; he chose the thin
  rail that grows into a slim band on hover). `#time-rail` sits in
  `.editor-pane` after the status line. `renderTimeRail()` runs from
  `renderFilmstrip()`: a `.time-rail-part` button per section with
  `flex-grow` set to `getSceneDuration`, `#time-rail-playhead` placed by
  `updateTimeRailPlayhead()` (from `setPlayheadCue`) with
  `cueTimelineSeconds`, and the total in `#time-rail-total`. The rail is 6px
  in the layout; `.time-rail-track` is absolute and grows to 30px on
  `:hover` (inside `@media (hover: hover)`, after 0.12s), `:focus-within` or
  `.is-open`. `onTimeRailClick` makes the first tap open it where
  `(hover: none)` matches, and a press on a part calls `showFilmstripScene`.
  A `pointerdown` outside closes it. Roving tabindex, arrow keys, Home, End,
  Escape. No zoom, no ruler, no drag, no preference.
- Phones and tablets (issue #380), checked with touch at 360x740, 390x844,
  844x390, 820x1100 and 1100x820: no sideways scroll at any of them.
  `SHEET_PHONE_MEDIA` also matches screens under 500px tall, so a phone on
  its side folds to the bar alone, and the filmstrip rule needs
  `(min-height: 500px)`. Under `(pointer: coarse)` the card and section
  menu buttons are `--fc-control` (32px) and the section square has a 32px
  hit area. Taking every control to 44px is #218, not done here.
- Left for later: a to-scale view for rehearsed times (#170) and retention
  (#204) is decided in those issues. The Edit companion keeps its own
  timeline tab.


## Three tabs in the sheet (issue #374, epic #381)

Kev chose on 2026-12-13 to fold Presenters into Lists for YouTube projects.

- The bar's tabs are Shots (was Storyboard; ids and `data-tab="storyboard"`
  are unchanged), Lists and Notes. `sheetTabWanted(name)` in `sidebar.js`
  decides the rest: Characters only when `body[data-script-style="film"]`,
  Comments when `storyboard.shared`, the user is not the owner, or there is a
  comment. `updateSheetTabs()` hides the others, numbers the Alt shortcuts by
  the tabs on show and fills `#sheet-comments-count` with the open threads.
- A panel without a tab still opens with `openSidebarTab`, and its tab shows
  for as long as it is open. Presenters is an option in the Lists chooser
  (`loadSelectedList` hands it to the Characters panel); "Script as a PDF" and
  "Comments" are items in the "..." menu.
- `GET /api/storyboards/{id}` returns `shared` (true when the project has a
  collaborator). The share dialog updates it on the page as people are added.
- The bar is 36px where `(min-width: 768px) and (pointer: fine)` matches, in
  the stylesheet and in `sheetBarPx()`; elsewhere it stays 54px so the tabs
  remain finger-sized under the grip.


## Quieter shot cards (issue #375, epic #381)

- A section is a column: `.scene-marker` is now its horizontal head (square
  `.scene-marker-line`, which shows the section in the script; the label,
  which renames it; `.scene-marker-time`; a Bootstrap dropdown in
  `.scene-marker-actions`) above `.scene-shots-group`. The tint behind the
  shots is gone.
- Kev (2026-12-13) did not want the always-visible "+" at the end of each
  section: `.add-shot-card` and the trailing `.scene-marker-add` are removed.
  Shots are added from the hover dot beside a card, the section menu's Add
  shot, or `.add-shot-line` in an empty section.
- The card's and the section's "..." have `opacity: 0` until hover or
  `:focus-within`, and are always shown under `@media (hover: none)`.
- `shotDisplayTitle(shot)` shows a title that is only the camera direction in
  sentence case, on the card and in the filmstrip's labels. The stored title
  is unchanged.
- The footer drops the clock icon and the rule; `.shot-duration` is pushed to
  the end of the line.

## Shot thumbnails as SVG layers (issue #376, epic #382)

Kev asked on 2026-12-13 for more interesting thumbnails, layered like Final
Cut Pro. Style: flat colour with the section's colour as the accent
(his choice on a decision card).

- `app/static/js/shot_thumbnails.js` holds the model and the art. A layer is
  `{ slot, art, ...options }`; `THUMBNAIL_SLOTS` is the drawing order
  (setting, subject, props, screen, text, badge) and `THUMBNAIL_ART[slot][art]`
  returns that layer's SVG. Unknown layers are skipped, numbers are coerced
  and text is escaped and cut to fit.
- `thumbnailLayersForKind(kind)` gives the default layers for each kind from
  `shot_kinds.js`. `thumbnailLayersFromConfig(config)` maps a thumbnail saved
  with the #78/#79 editor (`placeholder_config`: framing, people, background,
  sky, angle, move, label) onto layers, so saved thumbnails keep their
  meaning. `figure` (male/female) and `orientation` have no layer.
- `shotThumbnailSvg(card, { label })` is what cards, the filmstrip and both
  previews in the Edit shot dialog draw. Nothing on the project page fetches
  `/api/placeholders/image` any more.
- Colours are classes (`.shot-thumb .th-*` in `theme.css`) mixed with
  `color-mix` from tokens and `--scene`. The parts that must not flip with
  the theme use the two constant tokens, `prompter-bg` and `on-scene`. No new
  tokens.
- The server keeps both Pillow generators unchanged: the Final Cut Pro export
  and `/api/placeholders/image` still draw grey stills from the same
  `placeholder_config`. Stored data is unchanged; a stored layer list comes
  with the layer editor (#378). Composing layers from the script's own lines
  is #377 and the prop art library is #379.

## Thumbnails composed from the script (issue #377, epic #382)

- `composeThumbnailLayers(card)` in `shot_thumbnails.js` replaces the plain
  per-kind default for cards without a saved `placeholder_config` (a saved
  one still wins).
- `thumbnailShotFacts` reads a shot's lines: `// On screen:`, `// B-roll:`,
  `// Part:` and what is said. `thumbnailPropsIn` finds whole words from
  `THUMBNAIL_PROP_WORDS` (notebook, robot, wires, servo, controller, board).
  Cue lines are read first, then the typed title with the spoken lines. At
  most two props.
- Kind rules: screen recording puts the first spoken line in the window; top
  down puts props on the mat under the hands; B-roll, and a shot of no kind
  that names a prop, is the prop on a bench or desk with nobody in shot; a
  talking head gets one small prop beside the presenter unless there is
  on-screen text; film framings are left alone.
- Text: the on-screen cue, else a typed title (not the `!` line repeated), as
  a lower third. Cards pass `title: false`, since a card shows its title once,
  underneath; the filmstrip draws it.
- The card id is the seed: presenter side, studio or bench, scale, hand
  positions. Neighbouring ids never give the same talking head.
- The examples live in `tests/fixtures/shot_thumbnails.json`. Only the
  browser composes; the server's stills are unchanged.
- Not done: props from the breakdown (#356 to #358), which is not built. The
  six props here were ported from the agreed mockup; the full library is #379.

## Starter art library (issue #379, epic #382)

- Nine more props in `THUMBNAIL_ART.props`: `pico`, `pi`, `breadboard`,
  `motor`, `soldering_iron`, `multimeter`, `laptop`, `phone`, `printer`, with
  the `desk` setting. 35 drawings in all. Each prop is drawn around its own
  centre and placed with `thumbnailPlaced` (`x`, `y`, `scale`).
- `THUMBNAIL_ART_NAMES` names every drawing; `thumbnailArtList()` returns
  each with layers that show it alone. The gallery's "Shot thumbnail art"
  section (`#gallery-thumbnails`, `setupGalleryThumbnails`) lists them, and
  the layer editor (#378) will use the same names.
- `THUMBNAIL_PROP_WORDS` grew with them. "Raspberry Pi Pico" is a Pico: when
  `pico` is found, `pi` is dropped. A motor is no longer drawn as a servo.
- The drawings are functions returning SVG, not `<symbol>` elements as the
  issue said: options (place, scale, text) and the section colour need the
  markup inline.

## Outline beside the script (issue #393, epic #381)

Kev's idea, 2026-12-13; he agreed the mockup ("Build it as shown").

- `app/static/js/script_outline.js`. `#script-outline` is absolute over the
  left of `.editor-content`; `.outline-open` on that element sets
  `--script-gutter-left` to at least 17.5rem so the script keeps clear. On a
  wide window the script column does not move.
- Closed by default. `#outline-toggle` on the status line and Alt+O call
  `toggleScriptOutline()`; the choice is in `localStorage` under
  `filmcolab.outline`. Under 1100px (`OUTLINE_MEDIA`, and a media rule) it is
  not offered and a saved "open" is ignored, not cleared.
- `renderScriptOutline()` runs from `renderFilmstrip()`, so it follows every
  editor sync, and draws nothing while closed. `updateScriptOutlineCurrent()`
  runs from `setPlayheadCue`: the shot's row, or its section's when folded.
- A press calls `showFilmstripShot` / `showFilmstripScene`. Folds are kept for
  the visit only. Roving tabindex with the tree keys.
- Dragging a section row calls `reorderScenes(order)`, split out of
  `handleSceneReorder`, the same request the storyboard's lanes send.
- Not built: in the Storyboard view the script pane is folded, so the outline
  is not on show there and does not scroll the cards.

## Writing in the outline (issue #592, epic #381)

Kev asked on 2026-12-15 to sketch a video from the outline; he agreed the
mockups ("Build it as shown"), then asked for dragging shots and sections.

- `outlineEditing` in `script_outline.js` is the row being typed in:
  `{ kind: 'rename' | 'shot' | 'section', group, shot, value }`. It is drawn by
  `renderScriptOutline()`, so a redraw (a save answering, another device) puts
  the field back with what was typed. A new row is not in the script until its
  name is entered: Esc or Backspace on an empty name leaves nothing.
- Names are written with `editScript` and the block helpers in
  `script_cards.js` (`renameSceneBlock`, `renameShotBlock`, `newSceneBlock`,
  `newShotBlock`). A new section at (group, shot) splits that group: its shots
  from `shot` on move into the new section, as a heading typed there would.
  `outlineWriting` keeps the field's blur from saving while `editScript` moves
  the keyboard to the editor and back.
- Section rows carry an `aria-hidden` `.outline-add`; the keyboard way is F2
  then Enter. `#outline-add-section` and `#script-outline-keys` (the keys while
  typing) sit under the tree. View-only projects get none of it.
- Dragging: Sortable on the tree for sections and on each `.outline-shots` list
  (always drawn, empty for an empty section, so a shot can be dropped there),
  shared group `outline-shots`. Moves go through `moveScriptScene` /
  `moveScriptShot` -> `moveScriptBlocks` in `script_cards.js`: plain comments
  right on top of the moved card's heading go with it, plain comments right on
  top of the next heading stay with that card, a trailing `---` stays in place,
  shots written before any section stay first. `editScript` now passes the
  whole `{ preamble, groups }` as a third argument for this.
- The storyboard's own card drag still uses the server's move API.

## Layer editor (issue #378, epic #382)

Agreed with Kev from mockups on 2026-12-13 ("Build it as shown").

- The thumbnail panel in the Edit shot dialog is a layer list, front to back:
  text, props, screen, subject, setting, badge. `thumbnailEditorLayers` adds
  a hidden text, subject and badge when the picture has none, so each is one
  press away. The old option controls (framing, people, background...) are
  gone from the page; `/api/placeholders/options` and `/defaults` stay for
  the MCP tools.
- State in `thumbnail_editor.js`: `thumbnailLayers` (null while automatic),
  `thumbnailLegacy` (a thumbnail saved before layers, kept untouched until a
  change). Opening a row is not a change. `changeThumbnailLayers` makes one.
- Saved as `placeholder_config.layers` beside the old fields. No migration:
  the column is JSON. `CardThumbnail` in `card_schemas.py` validates layers
  (`ThumbnailLayer`: six slots, a name pattern for art, bounded numbers, at
  most 12) and stores them without empty keys. The server does not know the
  drawings, so an unknown art name is kept and draws nothing.
- `thumbnailLegacyFields(layers)` fills the old fields from the layers, so
  the grey Final Cut still (Pillow, unchanged) roughly follows.
- `from_title` marks text that is the shot's title: left off the card (the
  title is under it), drawn elsewhere with the card's current title.
- Added to the mockup: Side for props, an icon in the swatch of text and
  badge rows, a camera-move badge.
- Not built: your own picture as the top layer. It waits for #329.

## Opening a project quickly (issue #471, epic #484)

The project page needs five answers before it can show the script and the
shots: the project, its characters, the locations, the cards and the script.
`storyboard_detail.js` still reads them in that order, but they are no longer
asked for in that order.

- `preloadApi(endpoints)` in `app.js` asks for several answers at once. The
  first `apiRequest` (a GET) for each takes the answer already on its way;
  later ones ask the server as before. Saves are never answered this way.
- `project_preload.js` is the first script on the project page. It calls
  `preloadApi` for the five while the page's other scripts are arriving.
- On the projects page the same file warms a project: when the pointer rests
  on a tile for 150 ms, or presses it, the five are fetched and left in
  `sessionStorage` (`filmcolab.warm`) for 10 seconds. The project page uses a
  fresh warm copy and then tells the server the project was opened.
- Warming reads the project with `?peek=true`, which does not move it to the
  top of the list (`last_accessed_at` is left alone).

The script is never shown from an older visit: an editor that shows old text
and then swaps it would invite typing into the wrong version.

## The projects page draws at once (issue #470, epic #484)

`storyboards.js` keeps the list the server last sent (projects, folders and
plan) in `localStorage` under `filmcolab.projects`. On arriving,
`loadStoryboards` draws that list straight away and asks the server as
before; the server's list is drawn only if it differs, so tiles do not
flicker. The spinner is only seen on a first visit.

The kept list is marked with the end of the login token. A new login does not
match it and `removeAuthToken` (log out, or an expired login) deletes it. The
Show archived view is never kept.

## New project in place (issue #474, epic #484)

There is no New project dialog. `startNewProject()` in `storyboards.js` (the
New project button, the empty state's button and the N key) shows the form
`#create-storyboard-form` as the first tile in the grid: a name field, a
"Start from" button that opens the template choices, and a hint. Enter posts
`{ title, template, folder_id }` and opens `/storyboards/{id}?start=1`; Esc
puts the tile away.

- The grid is emptied on every redraw, so `renderStoryboards` parks the form
  outside the grid first and puts it back after, keeping the name typed and
  the cursor.
- The template chosen last is kept in `localStorage`
  (`filmcolab.newProjectTemplate`).
- `POST /api/storyboards` takes an optional `folder_id` (one of your own
  folders, else 404), so a project made while a folder is open starts there.
- `/storyboards/new` still works for links: it opens the tile, and Esc
  changes the address back to `/storyboards`.

## Tile actions happen at once (issue #473, epic #484)

On the projects page Delete, Archive, Unarchive and Move to folder change the
page first and tell the server behind it. None of them reloads the list.

- **Delete** (`deleteProjectFromTile`): the tile goes and an Undo toast shows
  for six seconds (`showUndoToast`). The `DELETE` is sent when the toast
  ends, or when the page is left. Undo only puts the tile back. There is no
  dialog on this page; the project page keeps its Delete dialog.
- **Archive** (`archiveStoryboard`): the tile goes (or dims, with Show
  archived on) and the server is told at once. Undo unarchives.
- **Move** (`moveProject`): the tile and the folder counts change at once.
- If the server refuses, the tile goes back and a message says why.
- `refreshProjects()` redraws from the list in memory and saves it for the
  next visit (#470). The plan count follows deletes (`adjustPlanCount`).
- `loadStoryboards` carries out any delete still waiting behind its toast
  first, so a fresh list never shows a project that is about to go.



## Your own picture on a shot (epic #336, issue #329)

- `cards.picture_key`, `picture_bytes`, `picture_width`, `picture_height`
  (migration a7e3c9d1f5b2). One picture per card; scenes can have one too
  through the API, the board shows shots.
- `app/services/card_pictures.py`: `prepare_picture` checks the bytes with
  Pillow (JPEG, PNG, WebP, GIF, BMP; 15 MB; 50 megapixels), applies the EXIF
  turn, flattens transparency onto white and saves a JPEG of at most 1920
  pixels. Files go to the cut media storage (`get_storage()`, local or S3)
  under `pictures/<storyboard>/`.
- `PUT` and `DELETE /api/storyboards/{id}/cards/{card_id}/picture` (editors,
  multipart `file`), broadcast as `card_updated`. `GET /api/pictures/{key}`
  needs `e` and `s`: an HMAC of the key and an expiry at the end of tomorrow
  (UTC), so the link is the same all day and cacheable (`immutable`, since a
  new picture gets a new key). `CardResponse.picture_url` carries it;
  `picture_key` is never sent.
- Old files go after commit: session events collect the key of a replaced or
  removed picture and of any deleted card (by hand, by the script sync, or
  with its project) and delete them in `after_commit`; a rollback keeps them.
- Page: `shotThumbnailSvg` draws `picture_url` as an SVG `<image>` (slice,
  like a still) in place of the layers, so the board, filmstrip and editor
  previews all follow. `card_pictures.js` takes a paste on the board (the
  card under the pointer, else the one last clicked; never while typing or
  with a dialog open) and a file dropped on a card. In the thumbnail editor
  the picture is the top section; with one set the layer list is hidden. A
  picture chosen or pasted in the dialog waits for Save, like the layers.
- Final Cut export: a shot with a picture puts `Media/shot_<n>.jpg` in the
  ZIP in place of the drawn `placeholder_<n>.png`.
- Not built here: pictures on the shoot list and the edit companion, which
  show no thumbnails today (a layout change that needs a mockup first), and
  counting picture bytes against the plan, which is #251.

## Teleprompter for one presenter (epic #336, issue #333)

- Automatic rule: names hidden and directions shown when exactly one person
  has `@` lines, or the script is read as plain text (#323); otherwise names
  shown and directions hidden, as before. `readingPrefs` (`teleprompter_reading`
  in localStorage, for every project) holds the person's own picks and speed.
- Names and directions change line heights, so they are room controls
  (`names`, `directions`), kept in the room state (`TELEPROMPTER_STATE_CONTROLS`)
  and applied before speed and position (`SNAPSHOT_ORDER`). A remote change
  overrides this device's pick without saving it. Changing either redraws
  with the line on the reading guide kept in place.
- With directions on, a blank line ends a speech (the md2script rule, as the
  character finder in #328 counts words), so the action after it is a cue.
  With them off the old reading stays: lines after a blank still belong to
  the speech.
- Speed is still sent as virtual px a second, so devices stay in step; the
  page shows and sets it in words a minute: words in `.dialogue-text` over
  the content's height, or an estimate from the text size before layout.
  Text size and setting changes keep the words a minute and re-send the
  speed. A first visit starts at `words_per_minute` from `/cards/hierarchy`
  (the reader's own, else the owner's, else 150).
- Time read and time left are the position and the distance to the end over
  the speed, so they match the scroll position on every device.


## Project covers (issue #479, epic #484)

Every tile on the projects page has a 16:9 cover and a chip saying where the
video has got to.

- **Which picture.** A published main video's YouTube thumbnail; else the
  shot the owner chose ("Use as project cover" in a shot's menu, stored as
  `storyboards.cover_card_id`); else the first shot that shows something (a
  screen recording, top-down or B-roll shot, a thumbnail set by hand, or
  lines that name a thing there is a drawing of); else the first shot; else a
  picture drawn from the project's name. `coverShot` in `storyboards.js`.
- **How it is drawn.** In the browser, with the layered shot thumbnails
  (`shot_thumbnails.js`), tinted with one of the eight scene colours chosen
  from the project's id. Nothing is rendered on the server.
- **What the list sends.** `GET /api/storyboards` adds `cover_card_id` and
  `cover_shots` to each project: the chosen shot first, then the first shots
  in script order, five at most, each with its first 240 characters
  (`app/services/project_covers.py`, one extra query for the page).
- **The chip.** The project's stage; "Shoot 3 of 14" while shooting;
  "Published" at Learn, or at Publish once a main video is linked.
- `cover_card_id` is a plain card id with no constraint, because storyboards
  and cards would otherwise point at each other. Setting it checks the shot
  belongs to the project; a shot that has since gone means automatic.

Not here yet: your own image as the cover (waits on #329) and an AI cover
(#417, #171).

## Home with Pinned and Recent (issue #478, epic #484)

The projects page opens on **Home**, the first row of the rail.

- **Rows.** Pinned, then Recent (the five opened last that aren't pinned),
  then More projects. With no pins and five projects or fewer there is
  nothing to separate, so Home is one plain grid (`homeSections` in
  `storyboards.js`). Archived projects stay out of Home.
- **Pinning.** The pin in the corner of a cover, or "Pin to Home" in the
  tile's menu. The tile moves at once and `PUT /api/storyboards/{id}/pin`
  is sent behind it; a failure puts it back and says so.
- **Per person.** `project_user_states` holds one row per person and
  project: `pinned_at` and `last_opened_at`. The list is ordered by the
  person's own `last_opened_at`, falling back to the project's
  `last_accessed_at` for projects they haven't opened since this shipped.
  Opening a shared project no longer reorders its owner's page
  (`app/services/project_user_states.py`).
- Folders and All projects work as before; only the default selection
  changed.

Not here yet: the P key to pin (with the other keys in #483).

## Series and seasons (issue #480, epic #484)

A top-level folder is a **series** and a folder inside it is a **season**.

- **Kind.** `project_folders.kind` is `series` or `folder` and is read on a
  top-level folder only. New top-level folders are series. A plain folder
  (client work, say) holds projects without naming a series for them. The
  row's colour menu turns one into the other.
- **Colour.** `project_folders.colour` is one of the eight scene colours. A
  new series takes the one used least. Every cover in the series, seasons
  included, is tinted with it (`series_colour` on each project in the API;
  `coverColour` in `storyboards.js`).
- **The Series field follows.** Filing a project in a series, or in one of
  its seasons, sets `storyboards.series` to the series' name. Renaming the
  series renames it on its projects. Moving a project out clears it. Inside
  a series the field cannot be typed over; outside one it is free text as
  before. Deleting a series, or making it a plain folder, leaves the name on
  its projects as text, so past videos keep their group on the Performance
  page (`app/services/project_series.py`).
- **Moving over.** The migration leaves existing folders plain. For each
  Series value in use it makes a series (or uses the owner's top-level
  folder of that name) and files the projects carrying the value that are
  not in a folder yet.

Not here yet: editing series without dialogs (#481) and shelves (#482).

## Editing series without dialogs (issue #481, epic #484)

Every change to a series, season or folder happens in the rail.

| Change | Mouse | Keyboard | Touch |
|--------|-------|----------|-------|
| New | New series button, type, Enter | the same button | the same button |
| Rename | double-click the row | F2 on the row | the pencil |
| Reorder | drag to the top or bottom quarter of another row | Alt with Up or Down | Move up, Move down in the row's menu |
| Make a season | drag onto the middle of a series | New season with the series selected | the same |
| Delete | the bin | Delete on the row | the bin |

- **Delete** takes the row away at once and shows Undo for six seconds; the
  request is sent when Undo runs out or the page is left. No project is
  deleted: they go back to All projects.
- **Order.** `PUT /api/folders/order` takes one parent and its folders in
  order, and a folder listed that was elsewhere moves in, so a drop between
  two rows is one request. The page shows the new order before the answer.

## Series shelves (issue #482, epic #484)

**All projects** is one shelf for each series, season and folder that holds
projects, then "Not in a series", then "Shared with me". An empty series
still has a shelf so its first episode can be started there. With nothing
filed anywhere the page stays one plain grid.

- **Episode order.** `storyboards.series_position` is a project's place in
  its folder. Projects never placed come after the placed ones. A project
  that moves to another folder goes last there until it is placed.
- **Dragging.** Tiles drag along a shelf and between shelves with Sortable,
  as shot cards do; on a touch screen after a press and hold. A drop is one
  request, `PUT /api/storyboards/order`, with the folder and its projects in
  order, and the page shows the result before the answer. A tile still
  drops onto a row of the rail. Dragging is off while a filter is on.
- **Without dragging.** Move earlier and Move later in a tile's menu, and
  Move to series or folder as before.
- **New episode.** The dashed tile at the end of a shelf names a project in
  place and makes it last in that series ("New project" in a plain folder).
  A series opened on its own shows the same order and the same tile.

## Adding scenes and shots without waiting (issue #475, epic #484)

Add scene and Add shot change the script, redraw the storyboard from it and
open the new card's name field before the save is sent (`editScript`'s
`shown` step in `storyboard_detail.js`). Until the save answers the card has
no id, so its field is found by place: which scene, and which shot in it.

- **Enter** saves the name and starts the next scene, or the next shot in
  the same scene, as one edit and one save.
- **Esc** stops. On the card the button added, the starting name stays, as
  before. On a card that Enter started, the card is taken away again.
- Leaving the field saves the name and stops.
- Card edits save one at a time, in order (`cardEditSaving`), so a quick
  Enter waits for the save before it and nothing overtakes.

## Find as you type, and keys (issue #483, epic #484)

- **Find a project** in the page header replaces the Format, Series and Tag
  menus. Every word typed has to be in the project's name, series, tags
  (with or without `#`) or format. While finding, the tiles are one grid of
  everything that matches, wherever it is filed; in the Archive row it
  looks through the archive. Esc clears.
- **Keys.** `/` goes to the field. The arrow keys move between tiles (the
  nearest tile in the row above or below, by where it is on screen), and
  Enter opens the one in focus because focus sits on its name link. From
  the field, the down arrow goes to the first tile and Enter opens the
  first match. `N` starts a project and `P` pins the tile in focus or under
  the pointer. Keys are off while typing, in a dialog or with a menu open.
- **Archive** is a row of the rail in place of the Show archived switch.
  Archived projects are fetched the first time it is opened and show only
  there. A plan with projects but none live still draws the rail, so the
  archive stays in reach.

## Quick switcher (issue #476, epic #484)

`B` on any page, or the search glass in the top bar, opens a panel of the
projects opened last (`quick_switcher.js`, loaded from `base.html`).

- **What it lists.** Up to seven projects in last-opened order, without
  archived ones or the project you are on. Once something is typed: series
  whose name matches (opens the projects page on that series) and a last
  row, "New project called …", which makes it and opens its script.
- **Speed.** It draws at once from the list the projects page keeps in the
  browser (#470) and then asks the server. Covers are drawn with the same
  code as the tiles (`project_covers.js`); on a page without the thumbnail
  scripts they are fetched the first time the panel opens.
- **Keys.** Up and down move and wrap, Enter opens, Esc closes and gives
  focus back. B is a letter while typing and does nothing in a dialog.
- The panel is a dialog with one field that owns a listbox
  (`aria-activedescendant`), so a screen reader hears each row as it is
  chosen.

Not here yet: commands (#410) and searching inside scripts (#411) are meant
to share this panel.

## App switcher (Kev's Power Tools)

The grid button before the brand, on every page with the top bar, opens the
list of Kev's other tools (`app_switcher.js`), as Puddle, Mermaid Factory,
Wellyboot BI, Markdown Studio and Redworks do.

- **One shared list.** `apps.json` in the kevspowertools.com repository. It is
  fetched each time the menu opens, never on page load, so a page costs no
  request to another site. The copy in the script shows at once and stays when
  the list can't be read.
- **Checked, not trusted.** An entry needs an id, a name and an `https` address
  on one of Kev's sites, and is drawn as text. FilmColab's own entry needs no
  address: it is marked as the current app and is not a link.
- Tools on kevspowertools.com open in the same tab, others in a new one.
- Speed budget raised on purpose for the one new script: 27 requests and 273 KB
  on the projects page, 64 requests on a project.

## Speed check in CI (issue #477, epic #484)

`npm run speed` (`tests/speed/budget.js`) opens the projects page and a
project in Chromium against a running FilmColab and compares what each
needed with `tests/speed/budget.json`:

| | requests | API calls | script (KB) | ready (ms) |
|---|---|---|---|---|
| Projects page, measured | 22 | 3 | 232 | about 150 |
| Projects page, budget | 24 | 4 | 260 | 2000 |
| A project, measured | 43 | 9 | 552 | about 200 |
| A project, budget | 46 | 10 | 600 | 3000 |

Requests, API calls and script size count only what this server sends
(not the CDN) and are the same on every run, so their budgets sit just
above today's numbers: one more script tag or one more call on page load
is fine, a handful fails the `speed` job in CI. Time depends on the
machine, so its budget is loose. Each number is the median of three loads.
To let a page grow, raise its number in the JSON in the same pull request
and say why.



## Installable app (PWA)

Kev asked on 2026-12-13 for FilmColab to be installable as an app. It is a
Progressive Web App rather than a native wrapper: one codebase, updates land
with each deploy, and the phone teleprompter and Final Cut panel already
cover the device-specific needs.

- `app/static/manifest.webmanifest`, served at `/manifest.webmanifest`:
  standalone, `start_url` `/storyboards` (the project list; signed-out users
  are sent to Log in by `app.js`), scope `/`, purple theme colour, a
  "New project" shortcut.
- Icons from `logo.svg`: `icon-192.png`, `icon-512.png`, and
  `icon-maskable-512.png` with the mark at 85% on a full-bleed purple square
  so Android's masks don't crop it. `apple-touch-icon.png` stays for iOS.
- `partials/favicon.html` (on every page, teleprompter and companion too)
  links the manifest, adds the iOS home screen title, and loads `pwa.js`.
- `pwa.js` registers `/sw.js?v=<app_version>` and turns the browser's
  `beforeinstallprompt` into **Install app** in the account menu.
- `sw.js` handles GET only: navigations go to the network with `/offline` as
  the fallback; versioned `/static/` files and version-pinned jsDelivr files
  are cache-first. Nothing under `/api`, no uploads or video, and websockets
  can't be intercepted by a service worker at all. The cache is named after
  the version, and older caches are deleted when a new worker activates.
- `/sw.js` is sent with `Cache-Control: no-cache` so a deploy is picked up on
  the next visit.

## Shoot list by setup (epic #336, issue #334)

- `shootGroups()` takes a third grouping, `setup`, from `shotKind()` (issue
  #325): talking_head, top_down, screen_recording, broll, then everything
  else as "Other shots". Setups keep that order (tripod, overhead rig,
  screen) and empty ones are left out. Every grouping's heading now adds the
  total time.
- `shotListTitle()`: a title equal to the `!` line (an untitled shot) shows
  the first line that isn't a cue, heading, comment or aside, cut to eight
  words.
- `isRecordedShot()`: a screen recording, or a shot whose `@` lines are all
  V.O.; its tick says Recorded. Same `filmed` status underneath.
- Read on teleprompter sends `teleprompter_seek` (card, line 0) on the
  project socket, as the storyboard page does: open teleprompters move, and
  with none open the next one starts there. It then opens the teleprompter in
  one named tab per project.

## Props on a shot (issue #360, epic #368)

- Before this, `Prop` and `CardProp` rows could only be made through
  `/api/metadata/props`, so the Props list was always empty.
- A prop is now a `// Prop: name` line in the shot's script (`// Props: a, b x2`
  for several; `x2`, `(x2)` or `2 x` for a number). The script stays the one
  source of truth, as for `// Part:` and `// B-roll:`.
- services/script_props.py (`props_in`) and js/script_props.js (`propsIn`,
  `withProps`, `projectPropNames`) share tests/fixtures/script_props.json.
- Edit shot has a Props field that reads and rewrites those lines in the
  dialog's script field; saving goes through the normal script save.
- `PropsListGenerator` and `ShotListGenerator` add script props to any
  `CardProp` rows (joined by name), so the Lists tab, shoot list and companion
  show them with no change of their own.
- No schema change. The breakdown panel (#359) will write the same lines when a
  suggestion is accepted.

## Script breakdown: the physical-things word list (issue #357, epic #368)

- Breakdown finds props without an LLM: a tagger finds nouns (#356) and this
  list says which nouns are things you can bring to a shoot.
- `app/static/data/things.txt`: about 22,000 words and phrases, 105 KB
  gzipped, one a line with a category letter first (p prop, w wardrobe,
  v vehicle, a animal, s set piece).
- `scripts/build_things.py <wordnet dict>` builds it from WordNet: a noun is
  kept when one of its three commonest senses sits under artifact, food,
  clothing, vehicle or animal, unless its commonest sense is a person. Places
  are left out; scene headings name those.
- `scripts/things_overrides.txt` is the hand-kept correction file ("p van",
  "- pocket"). A test fails if it changes without a rebuild.
- `js/breakdown_words.js`: `loadThings()` fetches the list once on demand,
  `thingCategory(things, phrase)` tries the whole phrase and then its last
  words, with plurals.
- WordNet's licence notice is in `app/static/data/README.md`.

## Script breakdown: the scanner (issue #356, epic #368)

- `js/breakdown_scan.js` finds the nouns a script names, with no LLM and no
  server call. `scanScript(nlp, markdown, {characters})` returns one entry per
  thing: `key` (plurals joined), `phrase` (as first written), `described`
  (with the adjectives before it, so "soldering iron" can be looked up),
  `head`, counts for `action` and `dialogue`, and `found` (line, section,
  shot, source for each mention).
- `breakdownLines` picks what is read: action lines and the lines under a `!`
  marker count as action, lines after an `@NAME` cue as dialogue. Comments,
  headings, transitions and parentheticals are skipped.
- The tagger is compromise 14.21.0 (`two` build, MIT), vendored in
  `app/static/vendor/` and loaded only by `js/breakdown_worker.js`, a Web
  Worker, so nothing is downloaded until a scan is asked for and typing never
  waits. `scanScriptInBackground` is the page's way in.
- Known characters are left out, as are names in capitals, pronouns and a
  short stop list. The scanner does not judge what is a prop: the word list
  (#357) and the panel (#359) do.
- Known slips of the tagger: a verb after a noun can join the run ("white van
  rolls past"), and a plural after a noun can be read as a verb ("car keys").
  The panel should fall back to single words when a run is not in the list.
- Test scripts are in `tests/fixtures/breakdown/`.

## Script breakdown: product and file names (issue #358, epic #368)

- `js/breakdown_names.js` finds the names no dictionary has: "Raspberry Pi
  Pico", "SG90", "main.py", "GitHub". `findNames(lines, {characters})` takes
  the lines the scanner picks (`breakdownLines`, #356) and returns each name
  with its kind ("file" or "name"), counts for action and dialogue, and where
  it was found.
- A name is a word with a capital in the middle of a sentence, a capital
  inside it (GitHub), letters mixed with digits (SG90), or a file ending.
  Neighbouring name-words join ("Raspberry Pi Pico", "Pico W").
- A sentence's first word counts only when the script uses it as a name
  elsewhere. An abbreviation alone (USB, GPIO) is not a name; the scanner
  finds "USB cable" as a noun. "the 3D printer" is a thing, "3D print it" is
  not. Characters, days and months are left out.
- A short name joins the longer one that contains it: "Pico" is counted under
  "Raspberry Pi Pico".
- Category (part, tool, software or screen) is the panel's job (#359, #362):
  it knows the shot kind each mention sits in.

# Edit stage (epic #444)

**Edit page (#432).** `/storyboards/{id}/edit` (`edit.html`, `edit_stage.js`
with `cuts.js` and `review_links.js`) is the Edit stage: the stage bar's Edit
(`STAGE_BAR_PAGES.edit`) and the next-step button for the export step go
there. It has two parts: "Send to Final Cut Pro" (downloads
`/api/export/storyboards/{id}/fcpxml`, opens the companion popup, and reads
the `fcpxml_exported` step from `/steps?include_hidden=true` to say when it
was last sent) and the cuts list. `editNextStep()` picks the line at the top:
open notes on the newest ready cut with any, else export when nothing was
sent and there are no cuts, else upload. The primary button is the export
until there is an export or a cut, then the upload. `GET
/api/storyboards/{id}/cuts` adds `open_notes` per cut (top-level notes with no
resolution). `/storyboards/{id}/cuts` redirects (301) to the Edit page; the
Cuts item left the project's tools menu, and a cut's page links back with
"Edit".
## Shot colours (issue #22, epic #510)

- `cards.colour` (nullable string): `rose`, `peach`, `lemon`, `mint`, `aqua`,
  `sky`, `lavender` or `sand` (`SHOT_COLOURS` in `card_schemas.py`; the API
  refuses anything else with 422). NULL is no colour. Set it with
  `PUT /api/storyboards/{id}/cards/{card_id}` `{"colour": "mint"}`; null clears
  it. The hierarchy, card responses and the live `card_updated` message carry
  it. It is the card's own, like its picture: not in the script, and kept when
  the script saves because the card keeps its id.
- Tokens `shot-<name>` (light pastels, dark muted tints). `.shot-colour-<name>`
  sets `--shot-colour`; a shot card with one takes it as its background.
- `storyboard_detail.js`: `SHOT_COLOURS`, `shotColourClass`,
  `shotColourSwatchesHTML(current, action)` (No colour then the eight, the
  current one `aria-pressed`). The shot card's "..." menu has a Colour row that
  calls `setShotColour`; Edit shot has a Colour field (`#card-colour-field`,
  hidden for scenes) that keeps the pick in `#card-colour` and sends it with
  the picture in one PUT, only when it changed.
- Gallery: "Shot colour swatches" and a coloured card in "Scene marker and
  shot cards".

## Project documents (issue #454, epic #464)

A video's notes beside its script: the brief, talking points, research,
outline, hook, thumbnail ideas, script review, fact check, impact score, shot
list, graphics, build log, script notes, blog post, YouTube description,
social posts and newsletter, plus any number of plain notes. They replace the
numbered notes of an Obsidian production folder, so the pipeline that wrote
into the vault can write into the project.

- **Kinds** live in `app/services/document_kinds.py`: key, label, the number the
  note has in the vault (`07 Brief`, `12 Fact Check`), and the group the list
  shows it under (Develop, Script, Production, Publish, Notes). A project has
  one document of each kind and any number of notes; the list keeps the
  pipeline order. The script is not a document.
- **Storage**: `project_documents` (markdown, title, status draft or done, who
  last wrote it and whether that was a person, their assistant over an API
  token or MCP, or an agent) and `project_document_versions`.
- **Versions** (`app/services/project_documents.py`): before a save changes the
  text, the old text is kept as a version when someone else wrote it or the
  last version is over five minutes old, like the script (#300). So an agent's
  rerun never replaces a person's edit without a way back. The newest 50 are kept.
- **API** under `/api/storyboards/{id}/documents`: list (with a one line
  summary of each, from the first line of text that isn't a heading, embed or
  table), create, read, update, delete, versions and restore.
  `GET/PUT .../documents/kind/{kind}` reads or writes the document of a kind,
  making it if needed: the call a pipeline step makes.
- **Page** `/storyboards/{id}/documents` (`project_documents.html`,
  `project_documents.js`, `documents.css`), opened from Documents in the
  project's "..." menu. The list on the left by group with New document; with
  nothing open, every document as a card with its summary, status and who
  wrote it last; a document opens with Write (saves as you type) and Read
  (rendered, front matter and Obsidian embeds left out), Done, History (diff
  against now, restore), Copy as markdown and Delete. Viewers read only.

## Creative direction and the decision log (issue #455, epic #464)

The single source of truth for a video's locked creative decisions, which
every agent and assistant reads first (in the vault it was the
`00 Creative Direction` note).

- **Fields** (`creative_directions`, one per project): working title, A/B
  title, title shortlist, pillar, audience, tone, mention limits, hook,
  thumbnail concept and notes. `locked` names the fields only a person can change.
- **Rules** (`app/services/creative_direction.py`, `change_direction`): only a
  person (not an API token) locks or unlocks. An assistant or agent may fill in
  or change unlocked fields and may send a locked field unchanged, but
  changing one is refused with 409. Locking a field, unlocking it and choosing
  a hook or thumbnail each add a decision log row by themselves.
- **Decision log** (`creative_decisions`): what, why, who (username, API token
  name or agent) and whether a person or assistant. Assistants add rows; only
  people remove them.
- **Channel profile** (`channel_profiles`, one per user, on the Profile page):
  voice, pillars, audiences, notes. Empty project fields show it as a
  placeholder, and `agent_context()` fills pillar, audience and tone from it.
- **Agents** read `GET /api/storyboards/{id}/direction/context` (the direction
  first, then locked fields, channel profile, decision log and the rule to
  honour locks). `GET .../direction.md` gives the vault-shaped note, used by
  download (#462).
- **Page**: Creative direction is the first item on the Documents page:
  each field saves when you leave it, with a lock beside it, then the log and
  an Add decision row. A locked working title shows on the workflow board tile
  (`working_title` in the project list, `add_working_titles`).

## MCP tools for documents and creative direction (issue #463, epic #464)

So the Claude Code pipeline that wrote into the Obsidian vault writes into
FilmColab. Tools on the MCP server (`app/mcp_server/server.py`), each a thin
call to the REST API with the caller's token, so the web app's role checks
apply and writes are credited to the token's name as "your assistant":

- `get_creative_direction` (the agent context: direction first, locked
  fields, channel profile, log), `update_creative_direction` (unlocked fields
  only; a locked one comes back as the 409), `add_decision`.
- `list_documents`, `read_document` (by kind or id), `write_document` (whole
  document of a kind; with `finish_step`, the workflow step of the same key is
  marked done and linked to `/storyboards/{id}/documents#doc-{n}`), `add_note`.
- The server's instructions tell agents to read the creative direction first
  and to keep stage outputs as documents, not files.
- `docs/mcp.rst` maps each vault note to its kind and gives a pipeline prompt
  that targets these tools. Ideas, findings and the impact verdict get their
  own tools with their features (#453, #457).

## Ideas bank (issue #453, epic #464)

Ideas that are not projects yet, in place of the vault's `Ideas/` notes.

- **Storage**: `ideas`, private to their owner: title, markdown text, status
  (draft, open, in progress, done, dropped), rating 1 to 5, priority, rank,
  starred, topics (JSON list), pillar, audience, difficulty, series, the date
  it was had, the project it became (`storyboard_id`, SET NULL on delete) and
  `source_key` for re-imports (#461).
- **Views and sorting** (`app/services/ideas.py`): Best (rated 4 or more, not
  done or dropped), Open (open or in progress), Drafts, Done (done or
  dropped), All; sort by rating, priority, date or rank, starred first except
  by date and rank. Filtering by topic, series and words happens in Python over
  the owner's ideas: a few hundred rows, and topics are JSON.
- **API**: `GET /api/ideas?view&sort&topic&series&q` (with counts per view and
  the topics and series in use), `POST`, `GET/PUT/DELETE /api/ideas/{id}`,
  `POST /api/ideas/{id}/start`, `GET /api/storyboards/{id}/idea`.
- **Start a project** reuses `create_storyboard` (so the plan limit applies):
  stage Develop, the idea's title, series and topics as tags, its first
  paragraph as the description, its text as a note document "Idea", its pillar
  and audience in the creative direction. The idea goes to in progress and
  links to the project; a project reaching Learn or being archived marks it done.
- **Page** `/ideas` (`ideas.html`, `ideas.js`, `ideas.css`): view buttons with
  counts, find, topic, series and sort, a one line add, rows with star,
  rating, priority, status, topics and the project; an idea opens in an
  offcanvas panel where each field saves on change.
- **Quick idea** (`quick_idea.js`, in `base.html`): the light bulb in the top
  bar on every page opens a one line box; Enter saves a draft. The Ideas nav
  link hides under 576px (reach Ideas from the box) and on the project page.
- **MCP**: `list_ideas`, `add_idea`, `update_idea`, `start_project_from_idea`.

## Publish pack (issue #458, epic #464)

- **The pack** (`app/services/publish_pack.py`): blog post, YouTube
  description, social posts and newsletter, in that order because each links
  to the one before. They are project documents; the pack page
  (`/storyboards/{id}/documents#publish`, `publish_pack.js`) shows each one's
  state with Open or Write it.
- **Required mentions**: `publish_requirements` rows (words or a link, the
  kinds it must appear in, a note). Each is checked in each place as met,
  missing or not written yet; matching ignores case, spacing, `https://`,
  `www.` and a trailing slash. A miss in a written document counts:
  `requirements_missing` on the steps list puts "2 missing" beside Publish.
  Agents get them as `required_mentions` in `/direction/context`. When the
  client brief (#421) lands, its required mentions should write these rows.
- **Jekyll draft**: `GET /storyboards/{id}/blog-post.md` keeps the post's own
  front matter and adds what it lacks: title (locked working title, else the
  post's heading, else the project title), date (target publish date, else
  today), tags, cover (the main video's YouTube thumbnail), `youtube`, and
  `published: false`. File name `YYYY-MM-DD-slug.md`.
- **MCP**: `get_publish_pack`, `add_required_mention`.

## Script checks (issue #457, epic #464)

- **Storage**: `script_findings` (review notes and fact checks: quote, finding,
  severity or verdict, source, suggestion, status, pass) and `impact_scores`
  (verdict, overall, dimensions; the newest counts).
- **Placing** (`app/services/script_checks.py`, mirrored in `script_checks.js`
  against the live editor text): the quote exactly, else its words in order
  with spacing, case and markup between them ignored. Not found is
  *unplaced* and listed apart, never dropped.
- **Loading**: `script_checks.js` (the marks and counts) loads with the
  project page; the Checks tab's list and buttons are in
  `script_checks_pane.js`, fetched the first time the tab opens, so the page
  stays inside the speed budget (#460 needed the room).
- **Passes**: each post of a kind is a pass; the open findings of earlier
  passes close as fixed (quote gone) or replaced (still there), recording the
  script's saved time, so history shows what each script fixed.
- **The hold**: while the newest score is Revise and not cleared, agent
  (API token) writes to Publish steps (running or done) and to Publish
  documents get 409; people are never held. Only a person clears it
  (`POST .../impact/clear`); a later Ship lifts it.
- **From notes**: `PUT .../documents/kind/fact_check` with a Claim table and
  `.../kind/impact_score` with a VERDICT line also post findings and a score
  (the editor's own saves don't), and so does the Obsidian import.
- **UI**: a Checks tab on the script page (shown once there are findings, with
  the open count), marks in the editor's highlight in severity colours
  (`finding-mark` in `markedLineHtml`), Rewrite (selects the passage), Use the
  suggestion, Fixed, Dismiss with a reason, Reopen; the impact score with its
  dimensions and Let it through. Stage bar: "3 to check" beside Script, "Held"
  beside Publish (`findings_open`, `publish_held` on the steps list).
- **MCP**: `add_findings`, `list_findings`, `update_finding`, `set_impact_score`.

## Import from Obsidian (issue #461, epic #464)

- **Reading notes** (`app/services/obsidian_notes.py`, shared with the
  download in #462): a small front matter reader for the shapes a vault uses
  (`key: value`, `- item` lists, `[a, b]`, quoted values), keys in any case,
  `[[links]]` unlinked, `![[Nav - X]]` embeds dropped. Status words with or
  without emoji map to the five statuses; unknown words are reported.
- **What a production note becomes** is decided by its name first, then its
  number (`NUMBER_KINDS`), so a renamed or renumbered note still lands; the
  creative direction note fills fields from its sections (Locked title,
  Pillar & audience, Tone, Mention caps, Chosen options, Open items) and its
  Decision Log table, whose columns are found by their headings.
- **Transport**: the page reads the picked folder (`webkitdirectory`) and
  posts JSON, notes as text and pictures as base64, to
  `POST /api/import/obsidian` (`what`, `files`, `on_existing`, `dry_run`), at
  most 3,000 files. JSON avoids multipart's 1,000 file limit. `.obsidian`,
  `.trash` and `..` paths are dropped.
- **Video folders**: a folder holding a numbered stage note is one video; a
  pick with none is one video named after its top folder. A project of the
  same name (owned, any case) is updated or skipped; otherwise one is created
  with `create_storyboard` (plan limit applies, reported per video) in Script
  when there is a script, else Develop, with the series and topics of its
  notes. The script goes through `write_script`; documents through
  `create_document` / `save_document(keep_version=True)`.
- **Pictures** shown with `![[name.png]]` or `![](name.png)` are found by
  file name anywhere in the pick, stored as `pictures/<project>/doc-<hex>.jpg`
  and written `fc-picture:<key>`; a document's detail carries `pictures`
  (key to signed link) and Read swaps them in. Deleting a document does not
  delete its pictures yet.
- **Ideas** keep `source_key = obsidian:<path>`; an import matches on it, then
  on the title of an idea with no key (one typed in by hand). An idea that is
  already a project keeps its status.

## Content calendar (issue #459, epic #464)

- **Page** `/calendar` (`calendar.html`, `calendar.js`), linked from the
  workflow board: projects on their target publish date by month (Monday
  first) or as a list (remembered in `localStorage` `filmcolab.calendar`),
  embargoes on the day they lift, ideas pencilled in, and each slot of the
  cadence (default a fortnight, counted in Mondays from today) with no video.
- **Schedule template** (`schedule_templates`, one per user, made with the
  defaults when first asked for): days before publishing each stage is due,
  default develop 12, script 9, storyboard 8, rehearse 7, shoot 6, edit 3.
  Due dates are worked out from the publish date unless they were fixed:
  when the publish date changes the page asks whether they move too; keeping
  them stores them in `storyboards.stage_dues`. A collaborator's project uses
  its owner's template.
- **Late**: the project's own stage when its due date has passed. The board
  tile says "Script was due …", the stage bar says Late beside it and names
  each stage's due date on hover. Steps list carries `stage_dues` and
  `late_stage`; the projects list `stage_due` and `stage_late`.
- **Embargo**: `embargo_until` (a time) and `embargo_note`.
- **Pencilling in**: `ideas.planned_date`, set from an empty slot without
  making a project; an idea that became a project drops off.
- **Feed**: `GET /calendar/{token}.ics` (no sign-in, the token is the
  secret; `POST /api/calendar/feed/reset` changes it) lists publish dates,
  embargoes, stage due dates of the user's own projects, and pencilled ideas.
- **API** (`app/api/schedule.py`): `GET /api/calendar?start&end`,
  `GET/PUT/DELETE /api/schedule-template`,
  `GET/PUT /api/storyboards/{id}/schedule`, `GET /api/calendar/feed`.

## Quick notes (issue #456, epic #464)

- **Where**: a pencil button in the stage bar (`partials/stage_bar.html`
  includes `partials/quick_notes.html`), so it is on every project page and
  the phone shoot list. Two taps: the button, then type and press Enter.
- **Notes** (`quick_notes`): each is added as a `- ` line to the Build log or
  Script notes document (made when missing) and kept as a note to deal with.
  The last choice of document is remembered (`filmcolab.quickNoteTarget`).
- **Offline**: every note goes into a queue in `localStorage`
  (`filmcolab.quickNotes`) first and is sent from there; with no connection it
  stays (shown as *Waiting for a connection*) and is sent on the `online`
  event or the next page load. A `client_key` made on the device keeps a note
  sent twice as one. A refusal from the server drops it from the queue.
- **Placing** (`POST .../quick-notes/{id}/place`): a to-do `[TODO ...]` (the
  #403 marker) at the end of a section's first shot, or a production note
  `// Note: ...` (#209) at the end of a shot. The place is sent as line number
  and text; if the script moved, the first line with that text is used, and
  if it is gone the answer is 409. The script is written with
  `write_script`, so cards follow; the project page reloads the script on a
  `filmcolab:script-changed` event.
- **Count**: open Script notes are `notes_open` on the steps list, shown as
  "2 notes" beside Script in the stage bar.
- **API**: `GET/POST /api/storyboards/{id}/quick-notes`,
  `PUT/DELETE .../quick-notes/{note_id}`, `POST .../quick-notes/{note_id}/place`.

## Build stage (issue #460, epic #464)

- **Optional stage** `build`, between Storyboard and Rehearse, in
  `ProjectStage`, the default template, the schedule (7 days before
  publishing) and every stage list in the JS. A project has it when
  `storyboards.build_stage` says so, or when that is NULL and its format is
  `build` (`services/build_stage.py`, `Storyboard.has_build_stage`). The Edit
  project dialog has the choice (By format, On, Off).
- **Projects without it look as before**: their Build steps are dropped from
  the steps list, the tile's step count and the due dates; the stage bar and
  the board leave the Build segment and column out (the board shows the
  column only when some project has the stage or is in it).
- **Steps**: electronics, print, code, wire up, test, with `page: build`.
  A project that has the stage but no Build steps (made before it existed)
  gets them before Rehearse when its steps are next read.
- **Build page** `/storyboards/{id}/build` (`build.html`, `build.js`): the
  Build steps to tick, what the video needs against nice to have
  (`build_items`, `GET/POST/PUT/DELETE /api/storyboards/{id}/build...`),
  parts and links from the script (#327) and the Build log document, with
  *Add a note* opening the quick note dialog (#456) set to the Build log.
  Things needed and not done show as "2 needed" beside Build.

## Download as notes (issue #462, epic #464)

- **Download as notes** in the project's "..." menu (`project_download.js`, fetched when the item is pressed, so the project page loads no more than before)
  fetches `GET /api/storyboards/{id}/download/notes`: a zip with one folder
  named after the project (`services/project_download.py`).
- **Files**: `00 Creative Direction - <Title>.md` (written in the sections
  and bullets `direction_from_note` reads, decision log as a table; pipes and
  line breaks in a cell become `/` and a space), `01 Script - <Title>.md`,
  each document as `NN <Kind label> - <Title>.md` by its vault number, notes
  as `<Note title>.md`, and the pictures they show in `attachments/`, the
  `fc-picture:<key>` links rewritten to `attachments/<name>`.
- **Front matter** on every file: `tags` (filmcolab and the kind), `series`
  as `"[[Series]]"`, `topics` (the project's tags), `date` (publish date,
  else when the project was made).
- **Round trip**: `tests/test_project_download.py` imports the zip back
  with the Obsidian import and compares script, documents, creative
  direction, decisions, series and tags. Not kept: a document's own title
  (the file is named by its kind), locks other than the working title, and
  line breaks in the hook or thumbnail. No schema change.
- #416 (download all projects) can call `project_files` per project.
## Slides in a project (issue #445, epic #451)

- One deck per project in `slide_decks` (`app/models/slide_deck.py`): slide
  markdown in the format `pykeynote` reads, stored exactly as typed. Saves go
  through `services/slide_decks.save_slides`, which keeps versions in
  `slide_deck_versions` with the script's rules (#300): the deck before each
  stretch of editing (5-minute gap), newest 50, always on a restore.
- API (`app/api/slides.py`): `GET/PUT /api/storyboards/{id}/slides`,
  `GET .../slides/versions`, `GET .../slides/versions/{v}`,
  `POST .../slides/versions/{v}/restore`. Reading needs access; writing needs
  owner or editor.
- Page `/storyboards/{id}/slides` (`slides.html`, `js/slides.js`,
  `css/slides.css`): markdown left, preview right. `js/slides_markdown.js`
  splits the markdown into slides the way pykeynote's `parse_markdown` does
  (--- not in a code fence, comments as settings, `#`/`##`, bullets by two
  spaces, images, pipe tables, `???` notes). The preview is HTML, sized from
  the slide's width with container units, not pixel exact.
- Workflow: Slides is a step stage (`StepStage` in `workflow_schemas.py`),
  not a project stage, so the projects board keeps its columns. The step is
  `make_slides` (`SLIDES_STEP`), placed after the storyboard steps by
  `add_slides_step`. `ensure_project_steps` adds it for formats in
  `SLIDE_FORMATS` (tutorial, explainer) or projects that already have a deck;
  the first save adds it to projects whose steps were already copied. The
  stage bar shows Slides only when a step has that stage.
- Duplicate project (#404) and download all (#416) don't exist yet; when they
  do, they should carry `slide_decks` too.

## Download the slides as a Keynote file (issue #448, epic #451)

- `pykeynote==0.5.0` (MIT, pure Python, needs `keynote-parser`) writes the
  `.key` file: `services/keynote_export.build_keynote` runs `from_markdown`
  in a temporary folder and returns the bytes, the slide count and the
  pictures left out. The endpoint runs it with `asyncio.to_thread`.
- Pictures: `gather_pictures` rewrites each image line (not in notes or code)
  to a file saved in the temporary folder. `project_pictures` is the only
  source: `shot:<card id>` (that card's `picture_key`, in this project), a
  signed `/api/pictures/pictures/<this project>/...` link, or a file under
  `/static/`. Nothing is fetched from the web, so the server can't be pointed
  at other hosts. A picture it can't find is dropped and reported as
  `{slide, src, reason}` in the `X-Slides-Missing` header (JSON).
- Endpoints: `GET /api/storyboards/{id}/slides/keynote?aspect=16:9|4:3` and
  `GET .../slides/markdown`. Anyone who can read the project can download.
  A deck pykeynote can't build (no slides, a layout without the text it is
  given) is a 422 with a sentence to show.
- A Keynote download adds `ExportHistory(export_type="keynote")` and fires the
  `slides_exported` auto event, which completes `make_slides`.
- `GET/PUT .../slides` return `pictures`: `shot:<id>` to a signed link, for
  the preview. The Slides page's **Shot picture** menu lists shots with a
  picture (from `GET .../cards`) and inserts `![title](shot:<id>)`.
- `js/slides_download.js` does the downloads for the Slides page and the
  project's tools menu (**Slides for Keynote**).

## Slide styles (issue #447, epic #451)

- `services/slide_styles.py`. A style is a dict: `transition` and
  `title_build`, `subtitle_build`, `body_build` (with `delivery`),
  `image_build`, each null or pykeynote arguments. Refs name styles:
  `builtin:<key>` (`BUILTIN_STYLES`: `wipe-and-fade`, Kev's look, and
  `plain`) or `style:<id>` (`slide_styles` rows, one person's).
- A deck's style: `slide_decks.style_ref`, else the project owner's
  `users.default_slide_style`, else `builtin:wipe-and-fade` (`deck_style`).
  A person may give a project a built-in, their own style or the owner's
  (`usable_by`).
- `build_keynote(..., style)` runs `apply_slide_style` after `from_markdown`
  with pykeynote's `parse_markdown` of the same text: a slide with a
  transition comment keeps it; a slide with any build comment keeps its
  builds. Otherwise `deck.apply_style(slides=[i])` sets title, subtitle and
  body builds, and each picture gets `image_build`. Directions are dropped
  for effects that don't move.
- API: `GET/POST /api/slide-styles`, `PUT/DELETE /api/slide-styles/{id}`,
  `PUT /api/slide-styles/default`, `PUT /api/storyboards/{id}/slides/style`
  (`{"ref": null}` goes back to the default). Deleting a style clears it from
  decks and the default.
- UI: `js/slide_styles.js` (Style picker on the Slides page, Slide styles
  dialog with a list and a form built from `STYLE_GROUPS`). It starts on the
  `slides:ready` event from `slides.js`.

## Slides from the script (issue #446, epic #451)

- `services/slides_from_script.py`, no AI. `script_sections(script, title,
  description)`: a `title` section from the project, then one per `###`
  heading with bullets from `// On screen:` cues (`CUE_COMMENT`, not B-roll)
  and list lines. Keys are slugs of the heading, unique (`what-you-need-2`);
  the hash is the first 8 hex of SHA-1 of the section's text with trailing
  spaces trimmed.
- A made slide starts `<!-- section: <key> <hash> -->`. pykeynote ignores
  unknown comments. `merge_sections(deck, sections)` splits the deck into
  blocks between `---` lines (not in code fences), keeping every block and
  separator exactly as typed, and inserts a slide only for sections whose key
  no block has: after the block of the nearest earlier section, else at the
  end (the title slide goes first). Nothing is replaced, so running twice is a
  no-op.
- API: `GET /api/storyboards/{id}/slides/script-sections` (what each section
  makes now) and `POST .../slides/from-script` (merge and save, keeping the
  deck before as a version; returns `added`).
- `js/slides_script.js`: compares each slide's `section` setting with the
  sections now: "Script changed" when the hash differs, "Not in the script
  now" when the key has gone. Review uses `diffScriptLines` from
  `script_versions.js`. "Use the script's version" puts in the new section
  markdown but keeps the slide's other setting comments and its notes; "Keep
  my slide" only rewrites the hash. Sections reload when the tab comes back.
- Copy cue copies `// Slide: <title>`; issue #449 reads those cues.

## Slide cues in the teleprompter, shoot list and companion (issue #449, epic #451)

- A cue is a `// Slide: <title>` line in a shot (or a scene's own text), so it
  moves with the script when it is edited and needs no table. `CUE_COMMENT` in
  `script_parser.py` takes `slide`; `cue_kind(word)` gives `broll`,
  `on_screen` or `slide`; `CUE_LABELS["slide"] = "Slide"`. The FCPXML note
  gets "Slide: <title>" through `shot_cues`.
- JS: `SHOT_CUE_LINE`/`shotCueKind` in `shot_kinds.js`; `script_cards.js` and
  the `NOTE_LINE` in `storyboard_detail.js` keep the line in card content.
- Teleprompter: `slideMarkerHTML` draws `.prompter-slide` (a block between
  lines, or inline inside dialogue and narration) instead of dropping the
  comment; it is not counted as words to read.
- Shoot list: `groupSlides(shots)` / `groupSlidesHTML` under each group
  heading; the shot's cue list shows it with the `bi-easel` icon.
- Companion: `slideAtShot(shots, shot)` walks the timeline: a scene's cue
  counts from its first shot, a shot's cue from that shot, and it stays up
  until the next cue. `slideNowHTML` sits under the scene heading.
- Creator lists put slide cues in Graphics as "Slide: <title>".
  `slides_from_script` ignores them (only `// On screen:` makes bullets).
- `/` menu: `slide-cue` in the notes group (film) and the cues group (YouTube).
- Not done here: the Edit checklist (#436, epic #444) does not exist yet; it
  can list the deck's slides when it lands.

## Slide tools for agents (issue #450, epic #451)

- MCP tools in `app/mcp_server/server.py`: `get_slides`, `set_slides`
  (whole deck, or one slide by 1-based `slide_number`; count + 1 appends),
  `list_slide_styles`, `export_keynote` (aspect 16:9 or 4:3; file saved under
  `FILMCOLAB_EXPORT_DIR` over stdio, `key_base64` over HTTP, plus
  `slides_page` and `missing_pictures` from `X-Slides-Missing`).
- `replace_slide(deck, n, markdown)` uses `split_blocks`/`join_blocks` from
  `slides_from_script.py`, so other slides and the `---` lines stay as typed.
- `PUT /api/storyboards/{id}/slides` takes `keep_version`; MCP writes always
  set it, so each agent write is its own History entry (the editor's autosave
  still coalesces within 5 minutes).
- Role checks are the API's: viewers can read, only editors can write.
- The Slides page does not update live when an agent writes; reload it.

## Shot length from the words (issue #16, epic #510)

- A shot's length is `calculateDuration(content)` (`calculate_duration` on the
  server): its spoken words at the owner's reading speed (`script_stats.js`,
  `setReadingSpeed`) plus 2s, between 3s and 300s. Nothing new is stored: the
  server already times shots this way when the script saves.
- A `// Duration: 12s` line in the shot overrides it. `parseMarkdownToScenes`
  marks such a shot `durationSet`, and `scenesFromScript` passes it on as
  `duration_set`. The card footer shows a set length with a pin
  (`.shot-duration-set`, title "Length set by hand").
- Edit shot's Length field holds only a length set by hand: blank otherwise,
  with the worked-out seconds as its placeholder and `cardLengthHint` under it
  ("Worked out from 24 words: 12s."), redrawn as the text changes. Blank on
  save drops the `// Duration:` line (`rewriteBlock`), so a shot whose words
  change no longer keeps its old length by accident.

**Edit steps that tick themselves (#437).** New auto events `cut_uploaded`,
`cut_shared` and `cut_notes_done` (`CUT_EVENTS` in
`app/services/workflow_steps.py`); `STEP_PAGES` gains `edit`. The default
`edit` step is now "Edit the video and upload a cut" (`auto=cut_uploaded`,
page `edit`), followed by the client steps `share_cut` and `review_notes`
(`CLIENT_EVENTS`). `ensure_project_steps` leaves the client steps out of a new
project and `add_cut_steps` inserts whatever cut steps the owner's template
has and the project lacks after its last Edit step (client ones only once
`has_review_link`), shifting later positions. `link_cut_events` gives an older
project's `edit` step its event without touching its status, name or tick.
`check_cut_steps` (called from `check_auto_steps` on every steps read) uses
the newest ready cut: any ready cut ticks `cut_uploaded`, any review link
ticks `cut_shared`, and `cut_notes_done` needs at least one top-level note and
every one resolved. The output link is the cut's page. `cut_approved` waits for
#246. The stage bar names them "Next: Edit and upload a cut", "Next: Send the
cut for review" and "Next: Work through the notes", all pointing at the Edit page.

**Cuts for working alone (#433).** `video_notes.only_me` (migration
e3b7d9f1a5c2, after e4b8d2f6a1c3): a member's note to self. `VideoNoteCreate.only_me` is honoured
on the member route only; replies inherit their thread's flag. `visible_to()`
filters lists (members see others' notes plus their own private ones, guests
see none), `can_see()` makes every single-note route 404 for anyone but the
author, and the FCPXML markers and the Edit page's `open_notes` use the same
filter. The notes panel shows an "Only me" box when the API has `onlyMe`
(the members' cut page). The Edit page and cut page carry no client wording;
"Share for review" stays one action in a cut's menu. The watch-through view is
the cut page as it is (J/K/L, C); the script pane comes with #434.

**Edit checklist (#436).** `app/services/edit_checklist.py` builds the list:
open top-level notes on ready cuts that the user can see (`only_me` filter),
newest cut first, then shot cards with `shot_status == "pickup"` by position.
`GET /api/storyboards/{id}/edit-checklist` returns `{items, count}`
(`EditChecklistItem`: kind note/pickup, id, label, detail, url) and the steps
list adds `edit_left`, which the stage bar shows as "N left" beside Edit. MCP
tool `get_edit_checklist`. On the Edit page (`#edit-checklist`, hidden when
empty) owners and editors tick a note (resolve done) or a pickup (card
`shot_status` filmed); the page reloads the list on visibilitychange. Creator
list ticks are browser-only, and script to-do markers wait for #403, so
neither is included.

**Script beside the cut (#434).** `cut_script.js` (`createCutScript`) on the
members' cut page only (`cut_review.html`; `review.html` has no pane). It reads
`/api/storyboards/{id}/cards/hierarchy`, so scenes meet chapters by card id
rather than by heading text; each shot shows `shotThumbnailSvg` and its
`markdown_content` lines (the `!` and `##` lines become the shot's name).
`player.on('frame')` highlights the scene from `chapterAt()` and scrolls only
the pane. Kev chose (card, 2026-12-13) a Notes | Script tab in the side
column over a panel under the player; `showCutSide()` keeps the choice in
`filmcolab.cutSide`, and C switches back to Notes. Notes already name their
scene (#250).

**Mark chapters as you watch (#435).** In `cut_chapters.js`, `startMarking()`
records the scene order (chapters by start), seeks to 0 and plays; S (or the
bar's "Start here") calls `markNext()`, which places the next scene at the
playhead with the existing `PUT /api/cuts/{id}/chapters/{card}` and keeps
what it replaced, so `undoMark()` (Backspace) puts the old start back or
resets to the estimate. Esc or Done ends it. No server change. Starting a
new version from the previous one's chapters waits for #245, and real shot
times from a Final Cut import wait for #390.

**Final cut against the plan (#438).** `cuts.is_final` (migration
f4c8e2a6b9d3 after e3b7d9f1a5c2); `services/final_cut.py` `set_final()`
unmarks any other cut in the project, so there is one final. `PUT
/api/cuts/{id}/final {final}` (editors; 400 until the cut is ready) and `GET
/api/storyboards/{id}/final-cut` (anyone on the project; null without a
final) give `FinalCutReport`: real seconds, target, planned (sum of
`project_scenes`), and per scene planned against real seconds from
`cut_chapters` (`placed` false means an estimate). Spoken words are the shot
cards' `markdown_content` counted as `script_stats.js` does (no `//` lines);
words over real length is the measured speed, offered when it is within the
account's 60-300 and at least 5 away from the current one (PUT
/api/auth/me). `final_cut.js` renders into any `[data-final-cut]`: the Edit
page's `#edit-final` and the videos dialog's `#videos-final` (Learn). The
performance dashboard's length is YouTube's, then the final cut's, then the
target. Offering to mark an approved version waits for #246.

**YouTube chapters from the final cut (#439).** `services/youtube_chapters.py`
turns `cut_chapters()` of the final cut into `YouTubeChapter`s (start in whole
seconds, rounded down). Names and left-out scenes live in
`storyboards.chapter_edits` (JSON by scene card id, migration a6d1f3b8c5e2
after f4c8e2a6b9d3), so the script is untouched; `PUT
/api/storyboards/{id}/youtube-chapters/{card} {title?, skip?}` (editors)
edits them and returns the report. The first kept chapter is forced to 0:00.
`chapter_problems()` checks three or more chapters, ten seconds each (the
last runs to the end of the cut) and names kept chapters after the first
whose start is an estimate. The report (`GET .../final-cut`) carries
`chapters`, `chapters_text`, `chapter_problems` and `can_edit`;
`final_cut.js` draws the list, problems, a read-only textarea and Copy. The
Publish view is the videos dialog, which already shows the final cut block.
The publish pack (#458) gets `chapters` from `publish_pack.final_cut_chapters()`: the text, problems and `in_description` (every chapter line found in the description document, compared with `_plain`); `publish_pack.js` shows it with Copy.

**Frame grab (#443).** `services/cut_frames.py`: `grab_frame()` runs ffmpeg
`-ss <t> -i <source> -frames:v 1 -q:v 2` on the stored source (local path, or
a 10-minute bucket link), never the proxy. `shot_spans()` shares each
chapter's frames among its shots by planned length (`duration` or 3s);
`shot_at()` and `fill_plan()` (placed scenes, shots without `picture_key`, at
most 60) build on it. The picture goes through `prepare_picture` and
`store_picture` (#329), so it is resized and stored like an upload. API in
`app/api/cut_frames.py`: `GET /cuts/{id}/shot-at?frame=`, `GET
/cuts/{id}/frames/{n}.jpg` (members), `POST /cuts/{id}/frames/{n}/shot
{replace}` (409 when the shot has a picture and replace is false), `GET|POST
/cuts/{id}/fill-pictures {card_ids}` (editors), with card updates broadcast.
`cut_frames.js` draws the menu under the player. No migration. Saving to
thumbnail ideas waits for #171, so the frame downloads instead.

**Transcribe a cut (#440).** Engine: faster-whisper on the server CPU
(`TRANSCRIBE_ENGINE`, `TRANSCRIBE_MODEL`, default base; `off` for self-hosted
installs), chosen so any cut can be transcribed from any device with no key;
the decision is written up in `docs/deployment.rst`. Table `cut_transcripts`
(one per cut, migration b7e2c4a9d1f6 after f4c8a1d6e3b9): status
queued/running/ready/failed, progress, engine, language, `words` as
`[{word, start, end}]` in seconds, the shape #391's TakeMatcher can read.
`services/cut_transcripts.py`: `transcribe_cut()` on its own single-thread
executor (not the cut processing one), ffmpeg 16 kHz mono WAV from the source
(`cut_frames.source_input`), engine `(wav, on_progress) -> (language, words)`
so tests pass a stand-in; `caption_cues()` breaks at 0.8s pauses, sentence
ends, 84 characters or 6 seconds for SRT/VTT; `resume_unfinished()` runs at
start-up. API `GET|POST /cuts/{id}/transcript`, `GET
/cuts/{id}/transcript.srt|.vtt` (member routes only, so guests never see
it). `cut_transcript.js`: third side tab, polls every 3s while running,
`findPhrase()` (last word may be partly typed), `wordAt()` follows the
playhead. Turning it on for guest reviewers is not built.

**Script against what was said (#441).** `services/script_match.py`, no AI:
`spoken_lines()` takes the script's said lines (not headings, `!` markers,
`//` comments, `@` cues, all-caps cues, parentheticals) with their scene
number, counted as the parser counts scenes. `match_words()` runs difflib on
normalised words; runs of 2+ equal words are anchors (one word only when it
is the whole line); a line said is its first to last anchored word. Unmatched
transcript runs first finish the sentence of the line they touch, then are
added lines (4+ words) or a few words more for the nearest line. Status from
`2*matched/(script words + said words)`: said >= 0.9, changed, dropped.
Dropped lines of 4+ words found in an added run (60% of words) are moved,
and split the run. Scene start = its earliest line said; scenes starting
before an earlier scene are moved. Changes: change/drop/add ids
(`change-<line>`, `drop-<line>`, `add-<after>-<n>`), recomputed on apply.
API `GET /cuts/{id}/script-match`, `POST .../script-match/chapters
{script_hash, scene_ids}` (CutSceneMarker), `POST .../script-match/script
{script_hash, change_ids}` (`write_script(keep_version=True)`, one version);
`script_hash` guards against a script that changed (409). UI
`script_match.js`, dialog `#script-match-dialog` opened from the Transcript
tab. Moved lines are reported but not reordered in the script. The optional
AI tidy-up through the gateway is not built.

**Shorts on the cut (#442).** Table `cut_shorts` (migration c3f9a7e1d5b8
after b7e2c4a9d1f6): title, start_frame, end_frame (inclusive). `services/
cut_shorts.py`: `frames_to_timecode` (drop frame too), in/out on the cut's
own clock (out = the frame after the last), `SHORT_LIMIT_SECONDS` 60 until
#415's setting exists, text from the transcript words in the range, CSV.
API `GET|POST /cuts/{id}/shorts`, `PUT|DELETE /cuts/{id}/shorts/{short}`,
`GET /cuts/{id}/shorts.csv` (member routes; editors change). FCPXML markers
take `shorts` (plain marker across the range, "Short: name"). UI
`cut_shorts.js`: fourth side tab, `.player-scrub-shorts` band with grips
dragged by pointer (saves on release). Not built: Shorts marked in the
script (#415 not built), carrying ranges to a new cut version (#271 not
built).

## Notes in the script (issue #27, epic #510)

- The sheet's Notes tab edits the script's notes block: a `// Notes` line and
  the `//` lines under it, up to the first line that is not a comment. A bare
  `//` is a blank line in the tab. `js/script_props.js`: `scriptNotes(md)`
  reads it, `withScriptNotes(md, notes)` rewrites it where it is, or adds it
  at the end of the comments at the top of the script with a blank line on
  each side (so it never joins `// Locations:`), and empty notes remove it.
- `storyboard_detail.js`: `loadNotes` fills the tab from the editor (not while
  you type in it, and not before `savedScript` has loaded: the tab is disabled
  until then). `setScriptNotes` changes only the lines that differ with
  `setRangeText(..., 'preserve')`, so the editor's caret and scroll stay put,
  then fires `input` so the draft, highlight, storyboard and save follow as
  for typing. Typing in the script, and a script from the server, refresh it.
- The parsers already skip `//` lines, so notes make no card or time, and the
  teleprompter skips them. `// Notes` has no colon, so the PDF's front matter
  stops there and the notes never reach its title page.
- `storyboards.notes` (the old Notes tab) is no longer written. The first time
  an editor opens the tab, any text there moves into the script's notes and
  the column is cleared with `PUT /api/storyboards/{id}` `{"notes": ""}`.
- `GET /api/storyboards/{id}` returns `script_notes` (`app/services/
  script_notes.py`); the edit companion lists it as project notes, or the old
  `notes` while a project has none in its script.

## Script breakdown: the Breakdown list (issue #359, epic #368)

- Breakdown is the first choice in the Lists tab ("Breakdown: what the script
  needs"). It is worked out in the browser: `js/breakdown_panel.js` scans the
  script (#356), finds names (#358), loads the word list (#357) and hands all
  three to `buildBreakdown` in `js/breakdown.js`, which decides what is shown.
  Nothing is sent to a server or a model. The list follows the script: it is
  scanned again shortly after each save.
- The page fetches the five breakdown files when the list is first chosen
  (`loadBreakdownScripts`), so they stay out of the project page's speed
  budget.
- Groups follow the writing style. YouTube: Parts, Tools, Software and files.
  Film: Props, Wardrobe, Vehicles, Animals, Set (the word list's categories).
  In the YouTube style a short list of tools sorts the Tools, file names and
  known software sort the Software, as does a name found only in screen
  recording shots; set dressing (desks, walls) is left out.
- Joining rules: a noun run is looked up whole, then word by word from its end
  ("van rolls past" is a van); a word inside a longer found name is that name
  ("Pico" is the Raspberry Pi Pico); a single word joins the one longer item
  that ends with it ("the servo" is the SG90 servos). Things only said aloud
  come after things seen.
- Add writes a line into each shot that names the thing: `// Part: name` for
  parts and software, `// Prop: name` for everything else (tools, and every
  film group), so the Parts and links list and the Props list fill from the
  same script. One undoable edit through `rewriteScriptText`. Add all does a
  whole group. A thing added by hand goes into the first shot. A thing with a
  line is shown as "In the script"; its menu takes the lines out again.
- Dismiss, Rename or merge (the name of another thing merges the two) and
  Move to another group are kept on the project in
  `storyboards.breakdown_choices` (JSON, migration `e9b4d6f8a1c3`), saved
  with `PUT /api/storyboards/{id}`; editors may save it, as they may the
  notes. Dismissed things are listed under "Show N dismissed" to bring back.
- "New" marks a thing found for the first time since the list was last opened
  in this browser (`filmcolab.breakdownSeen.<id>` in localStorage).
- A viewer sees the list without its buttons.
- `findNames` takes `known` names so software at the start of a sentence
  ("Thonny opens") is found.

## Script breakdown: test set and score (issue #364, epic #368)

- `tests/fixtures/breakdown/` holds seven scripts (a film scene, a maker
  video and the five built-in templates) and `gold.json`, a hand list of what
  each needs. `optional` things count neither for nor against.
- `tests/js/breakdown_score.test.js` runs the whole breakdown (scan, names,
  word list, `buildBreakdown`) over them and prints two numbers in `npm test`:
  **found** (of the things on the hand lists, how many are suggested) and
  **correct** (of the suggestions, how many are on a hand list). A suggestion
  matches a listed thing when they share their last word and one's words are
  all in the other, plurals joined: "SG90 servos" is "servo", "Car" is not
  "car keys".
- The test fails when either number falls more than `margin` (3 points) below
  `baseline` in `gold.json`. Starting baseline: 94% found, 92% correct. Raise
  it when the rules improve; change a hand list only when its script changes.
- The rules were shaped on these same scripts, so the numbers flatter them. A
  script nobody has tuned for will score lower. The issue asked for ten
  scripts; real ones of Kev's are the three still to add.
- Word list changes made while measuring: "robot arm", "weather station",
  "power supply" and "web server" added as two-word things; "hole" and "photo"
  taken out (`scripts/things_overrides.txt`).

## Experiment: a trained scorer for the breakdown (issue #365, epic #368)

Question: does a small trained model find enough more than the rules to be
worth its download? Step 1 of the issue was tried; the answer is no, so
nothing ships and the page loads nothing new.

- `scripts/breakdown_scorer_experiment.js` (run with `node`) trains a logistic
  regression over 13 clues about each noun the scan finds: on the things
  list, the list calls it a set piece, in an action line, only spoken, how
  often it is mentioned, more than one word, has a describing word, handled
  by a verb ("grabs", "plugs", "solders"...) within five words before it, has
  an article, an abstract ending, a digit, the writing style.
- It is scored on the test set of #364 (`tests/fixtures/breakdown/gold.json`,
  7 scripts, 135 candidates, 75 things on the hand lists), each script by a
  model trained on the other six, with the same matching as
  `breakdown_score.test.js`.

| At a 0.5 cut-off            | Found | Correct |
|-----------------------------|-------|---------|
| Rules as shipped            | 94.7% | 93.4%   |
| Rules, filtered by scorer   | 85.3% | 94.1%   |
| Rules plus scorer rescues   | 94.7% | 86.7%   |
| Scorer alone                | 85.3% | 86.7%   |

- Other cut-offs (0.3, 0.7) trade one number for the other and never beat the
  rules on both. The scorer rescued nothing the rules had missed.
- Why: the things list already carries nearly all of the signal (its weight
  is 2.5; "handled by a verb" is 0.6 and "has an article" 0.8). And there is
  little left to win: 72 of the 75 things are among the candidates at all, so
  a perfect scorer could lift Found by 1.3 points at most. The misses are
  things the scan never offers ("car keys" folded into "car", "bearing" read
  as a verb), which a scorer over candidates cannot reach.
- The model would be 13 numbers (under 100 bytes), so size was never the
  obstacle.
- Step 2 of the issue (label 2,000 to 5,000 scenes offline, train a token
  classifier of 11 to 23 MB) was not run. It needs a corpus of scripts with a
  clear licence and a test set large enough to show a real gain; with 75
  things, one item is 1.3 points. The scores here are also on scripts the
  rules were tuned on. Until real scripts show the rules failing, the cheaper
  fixes are in the scan and the things list.
- `tests/js/breakdown_scorer_experiment.test.js` runs the script and fails if
  a scorer variant comes out ahead of the rules, which would be the moment to
  look again.

## Script breakdown: per scene, everything to bring, the shoot list (issue #363, epic #368)

- `app/services/breakdown_sheet.py` reads the stored script each time, like the
  creator lists: `scene_needs(markdown)` gives each scene with its people
  (`@NAME` cues), parts (`// Part:`) and props (`// Prop:`); `all_needs` gives
  each part and prop once with its largest quantity, its shots ("2.1") and its
  scenes. Order is script order, never flat card position (#58).
- Two list keys on the existing route `GET /api/lists/storyboards/{id}/{key}`:
  `byscene` ("What each scene needs", "section" in the YouTube style) and
  `bring` ("Everything to bring"), each as html, csv or json. One route holds
  every key because a second route on the same path would never be reached.
- The Lists tab offers both after Breakdown. Everything to bring uses the
  creator lists' tick boxes (kept in the browser).
- Shoot list: `What to bring` is a folded block above the shots, filled from
  `bring?format=json`: the parts and props whose shots are not all filmed
  (`thingsToBring` in `js/shoot.js`). It stays open or shut while shots are
  ticked.
- Copying the parts as text for the description was already there (#327).
- Not in this change: the breakdown's other groups (wardrobe, vehicles) are
  written as `// Prop:` lines, so they show under Props here until custom
  categories (#362) give lines a category of their own.

## Script breakdown: tagging words by hand (issue #361, epic #368)

- Kev chose (card, 2026-12-13) tags kept as script lines, not stored beside
  the script as the issue first said. A tag is a line inside a shot whose
  first word is its kind: `// Part:`, `// Tool:`, `// Software:`, `// Prop:`,
  `// Wardrobe:`, `// Vehicle:`, `// Animal:`, `// Set:` (plurals read too).
  No new table: undo, versions, export and the lists all read the one text.
- `js/script_tags.js` holds the rules (`TAG_KINDS`, `readTagLine`,
  `scriptTags`, `tagMarks`, `addTag`, `removeTag`) and the tints' switch and
  legend. `js/script_tags_menu.js` is the "Tag as…" chip and menu, fetched the
  first time words are selected or Alt+T is pressed.
- Tints: `tagMarks(text)` gives ranges for every place the action or dialogue
  says a tagged name (plural forms too, longest name first) and for the names
  in the tag lines. They are drawn by `markedLineHtml` in the highlight layer
  as `.script-tag-<kind>`, a tint and underline in one of the eight scene
  colours, inside any comment mark. The Tags button (`filmcolab.tags`) hides
  them; the legend lists the kinds in use and hides below 1100px.
- Tagging writes the line after the shot's last words (`rewriteScriptText`,
  one undoable edit). Tagging a name as another kind moves it in that shot.
  Removing takes the line out of the shot the caret is in, or out of the
  shots that have it when this one has none.
- The Breakdown list (#359) now writes each group as its own kind (tools as
  `// Tool:`, wardrobe as `// Wardrobe:`), and What each scene needs,
  Everything to bring and the shoot list (#363) show every kind. The Props
  list and the Parts and links list still read only `// Prop:` and `// Part:`.
- Speed budget raised on purpose: one more request (47) and 610 KB of script
  on the project page, for `script_tags.js`.
- Left for #362: categories of your own, with a name and colour.

## Breakdown categories per style, and your own (issue #362, epic #368)

Mockup agreed 2026-12-13 ("Build it as shown"):
`script-breakdown/362-mockup/` in the project files.

- A project's own categories are a name and one of the eight scene colours
  each, at most 12. A tag of one is a line that starts with its name,
  `// Camera gear: overhead rig`, so the script stays the source of truth.
  Its kind (tags) and group (breakdown) are both `own:` and the name in lower
  case.
- Stored beside the Breakdown list's decisions, so no migration:
  `storyboards.breakdown_choices` gains `own: [{name, colour}]`, `show:
  [group]` (built-in groups switched on that the writing style leaves out)
  and `hide: [group or "own:key"]`. `PUT /api/storyboards/{id}` now replaces
  only the parts of `breakdown_choices` it is sent, because the list and the
  categories each save their own part. `groups` values may be `own:key`.
  Names are checked on both sides: up to 24 letters, numbers, spaces and
  `'&+-`, not a word a script line already starts with (`OwnCategory` in
  `storyboard_schemas.py`, `tagCategoryNameError` in the page).
- `js/script_tags.js` (on the page): `setTagCategories`, `tagCategoriesNow`
  (reads `storyboard.breakdown_choices` again whenever it is replaced),
  `tagKindInfo(kind)`, `tagClass(kind)` (`c1` to `c8` for an own category;
  CSS `.script-tag-cN`, `.tag-dot-cN`), `tagKindHidden`, and `readTagLine`
  reads an own category's line.
- `js/script_tags_menu.js` (fetched on first use) holds the rest:
  `tagMenuKinds(style)`, `tagCategoryNameError`, `tagCounts`,
  `retagLines(text, fromKind, toWord)`, "New category…" in the Tag as menu
  (`showNewCategoryInMenu`), the Categories list (`#tag-categories`,
  `toggleTagCategories`, opened by `#tag-categories-button` beside the
  legend) and `offerTagMoveForStyle(before, after)`.
- Rename: the script's lines are rewritten first (`rewriteScriptText`, one
  undoable edit), then the category, its place in `hide` and any `groups`
  values are saved under the new key. Delete asks first; its lines stay as
  plain comments.
- `js/breakdown.js`: `setBreakdownCategories(choices)` and
  `breakdownGroups(style)` (the style's groups, shown extras, then own, each
  with `hidden`). A hidden group suggests nothing but still lists what the
  script already has. The panel offers "Move to" for every group switched on.
- Server lists: `scene_needs(markdown, own)` and `all_needs(markdown, own)`
  in `breakdown_sheet.py`; `SceneNeeds.rows()` yields every category, own
  last, and the CSV files gain a column or a kind for each.
- Style change: after Edit details saves a different writing style, the page
  offers to move props to parts (YouTube) or parts to props (film). A
  `// Props: a, b` line becomes one `// Part:` line each.
- Speed budget for the project page raised from 610 to 616 KB of script on
  purpose: reading own-category lines has to be on the page to tint them. The
  menu, the form and the Categories list are in the lazy file.
## Two-column AV view of a script (issue #367, epic #368)

- The PDF tab has a layout switch, Screenplay or Two-column. The tab shows the
  PDF itself, so what is on screen and what downloads are the same file.
- `app/services/av_script.py`: `av_script(markdown, title, words_per_minute)`
  groups the script into sections of rows, one row per shot, from
  `parse_editor_scenes` (so rows and times match the shot cards).
  `split_shot` sorts a shot's lines: picture is the shot kind and title
  ("Talking head: Hook"), action, `// B-roll:` and `// On screen:` cues and
  transitions; sound is each `@NAME` with its lines and parentheticals. In a
  script with no `@` cue anywhere the plain text is the sound, as the
  teleprompter reads it. Other comments are left out.
- `render_av_pdf` draws A4 in Helvetica: Time (shot number, running start,
  seconds), Picture, Sound, with the column names on every page, a section
  heading kept with its first row, and rows of up to eight lines kept whole.
- `POST /api/script/render` takes `layout` (`screenplay` default, or `av`)
  and `words_per_minute` (60 to 400, default 150).
  `POST /api/script/storyboards/{id}/render?layout=av` uses the owner's
  speed. The two-column layout is always drawn in-process, also when
  `MD2SCRIPT_URL` is set.
- Page: `scriptLayout()` is the choice kept for the project on this device
  (`filmcolab.scriptLayout.<id>`), else two-column for the YouTube writing
  style and screenplay for film. `setScriptLayout` saves and renders.
## Import Fountain and Final Draft scripts (issue #366, epic #368)

- "Import a script" in the project's "..." menu (editors only) opens a file
  picker for `.fountain`, `.spmd`, `.txt` and `.fdx`. The reader,
  `js/script_import.js`, is fetched on first use (`importScript` in
  `storyboard_detail.js`), so the project page's speed budget is unchanged.
- Everything happens in the browser. `readFountain(text)` and `readFdx(xml)`
  both return `{ title, parts }`, parts being `{ type, text }` with the types
  scene, shot, action, character, parenthetical, dialogue, transition and
  note. `partsToScript` writes md2script: `### HEADING`, `! SHOT`, `@NAME`,
  `(parenthetical)`, `>> CUT TO:`, `// note`, and `// Title:` at the top.
- Fountain: title page keys at the top (only Title is kept), boneyard
  removed, `[[notes]]` alone on a line and `= synopsis` and `# section` lines
  become comments, forced lines (`.`, `@`, `!`, `>`, `~`) are read, scene
  numbers and the dual dialogue `^` are dropped. A line of capitals that opens
  with a shot word (CLOSE ON, WIDE, POV, INSERT...) becomes a `!` shot.
- Final Draft: each `Paragraph` under `FinalDraft/Content` by its `Type`
  (Scene Heading, Action, General, Character, Parenthetical, Dialogue,
  Transition, Shot); the first line of `TitlePage` is the title. A file is
  taken as Final Draft by its name or by its first tag.
- A scene whose first lines are not a shot gets `! SHOT`, as the editor would
  add on saving. The counts in the question ("Found 2 scenes, 3 shots and 3
  characters") come from the same pass.
- Nothing is replaced before the question is answered. The swap is one edit
  (`replaceScriptText`), so Undo puts the old script back, and the save that
  follows sends `keep_version: true` on `PUT /api/script/storyboards/{id}/
  markdown` so the old script is kept in History even when the last version
  is minutes old.
- PDF import is not part of this.

## Database integrity (issue #65, epic #56)

- Registration adds the user and their Free account in one transaction, so a failure can't leave a user with no account. The card handlers already commit once each since #59.
- The database enforces one account per user and one link per card for a character, location or prop (migration `b9e5d2a8c4f6`), and indexes the foreign keys list pages filter on.
- Models use SQLAlchemy 2.0's `DeclarativeBase`; email verification times are timezone-aware.
- Declined for now: `ON DELETE CASCADE` on every child foreign key. Postgres named those constraints itself when the tables were made, so changing them means finding each name on the live database; the ORM cascades already delete children with their storyboard, and nothing deletes rows by hand.

## Unused tables removed (issue #66, epic #56)

`scenes`, `scene_cards`, `card_versions` and `card_comments` and their models are gone (migration `c2f7a4e9d1b3`). Scenes are cards with `card_type` SCENE and `parent_card_id` on their shots; version history is `script_versions` (#300); comments are `comments`, pinned to the script. `export_history` stays: the FCPXML export records itself there and the workflow board reads it. If a dropped table ever held rows, the migration keeps them as `archived_<name>` instead of deleting them.
## Security hardening (issue #62, epic #56)

Each finding from the review, fixed or declined:

1. **Rate limits** (`app/services/rate_limit.py`, in memory, one worker): log in 10 a minute per address, and 5 wrong passwords a minute per username whatever the address; register 10 and resend verification 5 a minute per address; teleprompter pairing 10 a minute per address. Over the limit is a 429 with "Wait a minute and try again."
2. **Third-party files** stay on jsDelivr, pinned to exact versions with `integrity` (sha384) and `crossorigin`. `tests/test_security_hardening.py` fails on an unpinned URL or a missing hash. Vendoring was declined: the service worker already caches these files, and pinned hashes give the same protection against a changed upstream. The service worker refetches an opaque copy cached before the hashes.
3. **Errors**: the FCPXML export logs the traceback and tells the browser only what to do next.
4. **Download names**: every `Content-Disposition` filename is already reduced to letters, digits, spaces, `_` and `-`.
5. **Placeholders** are drawn once per shot type per process (`placeholder_for_shot_type`, cached).
6. **Settings**: `DATABASE_URL` has no default and the app stops with a clear message without it; a warning when `ALLOWED_ORIGINS` names localhost with `DEBUG` off.
7. **Token in WebSocket URLs**: moved to issue #94 with the refresh-token work.
8. **Headers**: `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` on every response (`app/services/security_headers.py`). A Content-Security-Policy is declined until the inline `onclick` handlers move into the scripts (#68).
9. **Changing your email** marks the account unverified and sends a new verification link.

## Splitting the project page's script (issue #68, epic #56)

- `storyboard_detail.js` is built from eleven parts in `app/static/js/storyboard/` by `scripts/build_storyboard_js.py`; a test fails when the built file is stale. One file still reaches the browser, so the speed budget's request count is unchanged.
- ES modules were not used: they would add a request per part, and the parts share globals with the other page scripts.
- The template's 41 inline `onclick` handlers are now `data-page-action` attributes with one delegated listener. The cards, filmstrip and comments that the script draws still use inline handlers; moving those is the next step before a Content-Security-Policy.
- The bulk card-sync endpoint is no longer needed: since epic #303 the script is saved as one `PUT` of its markdown and the server parses it.
- `innerHTML` audit: every user-written field goes through `escapeHtml`; a character's initials did not and now do. Lists come from the server already escaped.

## Who is in a project (issue #585, epic #584)

The project page's socket (`/ws/storyboard/{id}`) now knows who is behind each connection. `app/services/presence.py` keeps a `Presence` per socket in `ConnectionManager.presence`: the person's name (full name, else username) and initials, whether they can edit (owner or editor), a colour (the first of the eight `scene-*` colours nobody in the room has), and what the device says about itself.

- A page sends `{"type": "hello", "device": "Mac", "view": "script", "mode": "editing"}` after connecting, and again when any of those change. Labels are short plain words; anything else is ignored. Someone who can only view is always "viewing".
- The first hello is answered with `{"type": "welcome", "session_id": ...}` so the page can find itself in the list. Whenever what others see changes, the room gets `{"type": "presence", "people": [...]}`, in joining order.
- `user_left` carries the same `people` list, in one message, because a closing socket's handler may not get to send two. Sockets that never said hello (older pages, the Final Cut extension) still count in `active_users` but are not listed.
- The same person on two devices is two entries, each with its own colour: that is how "You, on an iPhone" shows.
- Rooms live in memory, like the teleprompter's, so this assumes one Uvicorn worker.

## Who's here in the top bar (issue #586, epic #584)

The bar's people count became a stack of circles (`#presence` in `storyboard_detail.html`, drawn by `renderPresence` in `app/static/js/presence.js`).

- On connecting, and whenever the Script or Storyboard view changes, the page sends `hello` with a device label worked out from the user agent (`deviceLabel`: Mac, iPhone, iPad, Android phone, Windows PC…), the view, and "viewing" for a view-only project. `welcome` gives its own session id; `presence` and `user_left` give the list.
- You come first, then everyone in the order they arrived. Four circles at most, the last as "+N". Each is the person's initials on their colour (`.is-colour-1`..`8`, the scene tokens); a dashed circle can only view; a phone has a small phone mark. On a phone only your circle and "+N" show.
- The menu names your own devices "You, on this Mac" and "You, on an iPhone", everyone else by name, with "Editing the script" or "Viewing the storyboard".
- Alone, or offline, nothing shows. The "Someone joined" toast is gone: the circles say it.

## Other people's carets in the script (issue #587, epic #584)

- The page sends `caret` {start, end} (nulls on blur) at most every 100 ms; the server keeps it on the presence entry (`PresenceRooms.set_caret`: people who can edit, after hello) and passes it on as `caret` {session_id, start, end}. The `presence` list carries each entry's last `caret`, so someone who joins sees everyone at once.
- `app/static/js/remote_carets.js` draws them in `.remote-carets`, a layer over the editor: positions come from a DOM Range on the highlight layer (`#markdown-highlight`), which holds the same text laid out the same way, so wrapped lines and tabs measure right. A bar and a flag per person, a tint per selected line; colours are the presence colours.
- Carets move with text changes before the next update arrives: `refreshRemoteCarets` (called from `updateHighlight`, which runs for your typing and server text alike) finds the splice with `scriptSplice` and shifts each caret through it (`shiftOffset`).
- The flag fades after two seconds still (`is-still`), so it never covers what you are typing. The outline gets `.outline-person-dot` on the row from `cueForEditorLine`, and the Who's here menu's **Go to** scrolls their caret into view.

## Live script edits put in one order (issue #588, epic #584)

`app/services/script_ot.py` lets several devices type in the same script at once. An edit is a text operation over the whole script: a list of parts where a positive number keeps that many characters, a string inserts it and a negative number deletes that many (the ot.js shape). `transform(a, b)` shifts two edits made on the same text past each other so that either order gives the same text, and nothing either person typed is dropped; where both insert at the same place the first to arrive goes first.

- `ScriptRoom` holds the text everyone has, a version (one more per edit) and the last 500 edits. `receive(base, op)` shifts an edit made on `base` past everything since, applies it and returns it as applied. A base older than the log, or newer than the room, raises `StaleEdit`; an edit that doesn't fit raises `EditError`. `replace(text)` brings in a change made outside (cards, API) as one edit.
- On the socket: `script_open` answers `script_state` (text, version), loading the stored script (`storyboard_markdown`) when nobody has it open. `edit` {base, ops, id} answers `edit_ack` (id, version) and sends `edit` (ops, version, session_id) to everyone else; `resync` (text, version) when it can't be placed; `edit_refused` for someone who can only view.
- The room closes when the last socket in the project leaves. Saving the room's text and pulling in outside changes is #590; until the editor uses it (#589) nothing sends these messages.
- `transform_index` moves a caret through an edit, for other people's carets (#587).

## Live typing in the editor (issue #589, epic #584)

- `app/static/js/script_ot.js` is the browser's copy of `script_ot.py` (`otFromSplice`, `otApply`, `otTransform`, `otCompose`, `otTransformIndex`), plus `LiveScript`, the usual OT client: at most one edit in flight (`pending`), typing made meanwhile composed into `buffer` and sent after the ack, edits from others transformed past both before they are applied.
- On connecting, the page sends `script_open`; `script_state` starts the client. If this device has typing that never reached the server it goes to the room on top; otherwise the room's text replaces the editor's.
- Every local change reaches the room through `updateHighlight` (typing, card actions, Undo, shot markers added on save) calling `noteLiveScriptText`, which sends the splice from the last text the client knew. Incoming edits go through `applyLiveEdit`: your caret and selection move with `otTransformIndex`, `replaceChangedText` keeps Undo to your own edits, and the storyboard redraws.
- `updateMarkdownFromCards` does nothing while live: the room's text is the script.
- The server takes one edit per project at a time and sends its ack and broadcast before the next (`ConnectionManager.script_locks`), so every device sees edits in the room's order, which the client relies on.
- `resync` restarts from the room's text, keeping typing it never got as a draft to restore; `edit_refused` (view only) stops the client. When the socket drops the client stops and saving works as before.
- Until #590 each device still saves the script with `PUT .../markdown` after its own typing, so the stored script follows the room's text a second behind.

## Server saves the live script, and reconnecting catches up (issue #590, epic #584)

- `app/services/live_script.py` `LiveSaver`: one debounced save per project, `SAVE_DELAY` (1 s) after the last edit, through `write_script`, so cards, versions and characters follow as before. A failed save tries again after `RETRY_DELAY`; the last device to leave saves at once (`ConnectionManager.close_script`). Each save sends `script_saved {version}`; `! SHOT` lines added on save come back to everyone as an edit (`bring_in`). A script with no scenes or shots is not stored over cards (`wipes_every_card`), as the editor already refused.
- `ScriptRoom` keeps `stored` (the text last stored) and `since_stored` (the edits since, composed). `stored_script_changed`, called from `save_script`, brings any other write (a card renamed on the storyboard, the API, MCP, a restored version) into the open room: `outside()` transforms the stored change past `since_stored`, so typing not yet saved is kept. The room's own save runs inside `saving_live()` and is skipped.
- Each logged edit keeps its origin `(client, id)`; edits from devices carry `client`. `script_open {base, epoch}` gets `script_catchup {edits, base, version, epoch}` when the same room (epoch) still has the edits since `base`, otherwise `script_state` (with `epoch`). An edit already in the log is not applied twice (`AlreadyHave`), and broadcast edits carry their origin, so a device whose edit went out on the old connection takes it as the ack.
- Client: `LiveScript.offline()` keeps the state and gathers typing while the socket is down; `catchup()` applies the missed edits, acks its own, sends an edit that never arrived again and then the offline typing. `saveScriptNow` no longer sends `PUT .../markdown` while live; the draft stays on the device until `script_saved` covers this device's last edit (`liveScriptStored`, which also reloads cards and characters). If the room was closed meanwhile and nobody changed the script, offline typing goes on top; otherwise it is kept as a draft to restore. When the socket gives up, the device saves the old way again (`leaveLiveScript`).

## Story cards: beats beside the script (Kev's ask, December 2026)

Helper cards for telling a better story, after Kev pointed at card decks of storytelling tactics. The cards and their wording are our own, written from general story craft; nothing is copied from a published deck.

- A beat is a line in the script, `// Beat: Setback`, under its section's heading, the same way a tag is a line (#361). No table and no migration: the script stays the one record, Undo and history cover it, and it is a comment to everything that reads the script aloud.
- `app/static/js/story_beats.js` holds the cards (`STORY_CARDS`: name, group, question, a maker example, a film example, what to say when it is missing), the shapes (`STORY_SHAPES`: beats in order) and the rules (`scriptBeats`, `addBeat`, `removeBeat`, `shapeProgress`, `suggestBeat`, `layOutShape`), then the panel. It is fetched on first open by `loadStoryBeats` in `script_outline.js`, so the page's request count and budget do not move until someone opens it.
- The suggested card is the earliest missing beat of the shape whose place in the shape is within one beat of where the caret's section is in the script, else the nearest. A story is told in order, so a missing setback is offered before the turning point.
- The outline draws beats with a few lines of its own (`outlineBeats`), so the chips show without the panel code.
- The chosen shape is kept in localStorage (`filmcolab.storyShape.<id>`), like the outline's state. It is a way of looking at the script, not part of it. Moving it to the project is the change to make if people want it to follow them between devices.
- Not built: beats on the time rail, checks that read the prose (for example whether the opening asks a question), and drafting an answer with your own AI key (#174).

## Footage tab: sort an event against the script (issues #605, #606, #607, epic #618)

Kev's ask: clips dropped into a Final Cut event need identifying against the story. Proposal: https://claude.ai/artifact/2GznCPTV6UjKVaf8YSxj8b

- Everything runs in the Final Cut panel on the Mac (`fcp-extension/`). No server change, no upload, no AI key.
- One record per clip, made once: the Takes tab's `Transcript` gained `recordedAt`, `camera`, `silences`, `fileSize` and `fileModified`, all optional so old records still load. A record with no `silences` is from before and is read again; a different size or change time means the file was replaced (`isStale`).
- Silences come from the loudness of each tenth of a second of the clip's sound (8 kHz mono, read from the audio already exported for speech recognition) and the words' times. Quiet is judged against the clip's own loud parts, so a quiet recording is not all silence.
- `TakeMatcher` first counts how many of a stretch's words are in the line at all, which skips most of a clip, so 100 clips against a 150 line script stays quick. Its results are unchanged.
- `FootageMatcher` (60% of a line, lines of three words or more) and `sortFootage` are pure functions in FilmColabKit with tests. A clip is listed under each scene it has takes of. A shot counts as not found when none of its lines is in any clip and no clip is filed under it; shots with no lines to say (B-roll) are not counted until #616.
- Clips belong to a project by being dropped on its Footage tab (`FootageLibrary`, `Footage/<storyboard id>.json`), because transcripts are shared by every project on the Mac.
- Filing by hand is a menu on the row, not a drag: rows are also where later drags into Final Cut start (#610).
- Not in this part: writing keywords back to Final Cut (#608), trim marks (#609, #610), angles (#611), filming time for B-roll (#616).

## Trim marks and sending them to Final Cut (issues #609, #610, #608, epic #618)

- `Trimmer.plan` (FilmColabKit `Trim.swift`) is a pure function of the matched clips, their records and any keepers chosen by hand. It returns each clip's marks in time order, never overlapping: keeper, false start, repeat, silence, off script.
- "Last complete take wins" is judged across the whole event, clips in the order filmed (recording time, else name), because a retake is often a new clip.
- The take matcher finds a line restarted mid-sentence as one long take, sometimes cut off at its window. `splitRestart` looks for the line's first two words coming round again and keeps the later run when it says as much of the line as the whole stretch; the earlier part becomes a false start. A line that repeats its own opening ("the servo and the servo horn") is not split.
- Off-script talk is shown but never rejected: an ad-lib may be the best thing in the clip.
- A keeper chosen by hand is stored as the clip's path and the take's start (`KeeperChoice` under `lineKey`), in the project's footage library on the Mac.
- `footageFCPXML` sends ratings, a keyword per scene and the Scene field in one event. Final Cut's own Hide Rejected then leaves the keepers. The event carries the name of the event the clips were dragged from, so Final Cut puts the marks in that event.
- Final Cut counts a rating's start in the clip's own timecode, so the record keeps `sourceStart`, read from the asset's `start` in the FCPXML Final Cut hands over when clips are dragged from its browser. The Takes tab's trimmed drag now uses it too.
- Still to be checked in Final Cut on a Mac: that importing the event updates the clips already there rather than adding copies. If it adds copies, the fallback is a separate "sorted" event (#608).

## Rough cut from the keepers (issue #613, epic #618)

- **Rough cut** in the Footage tab's header is a drag, like Marks: a new Final Cut project named "<project> rough cut". The editor's own projects are never touched.
- Kit: `RoughCut.swift`. `roughCut(outline:plan:records:assignments:)` gives `RoughCutPiece`s in script order (take, filed, missing); `roughCutFCPXML` writes the project.
- Keepers follow the script's lines, not the order filmed. Lines said in one go in one clip stay one clip.
- No keeper for a shot: clips filed under it by hand, cut to the planned length; none, a gap "Missing: shot 2.3 Title" of the planned length with a to-do marker.
- A clip filed under a shot that has keepers is B-roll, connected above its first keeper.
- Chapter marker on each scene's first piece. To-do marker on a keeper under 85% of its line (`TrimMark.score`).
- Each piece's note is "FilmColab shot <id>", for Import from Final Cut (#154).
- Single clips until angles are grouped (#612).

## Angles of the same moment (issue #611, epic #618)

- Kit: `Angles.swift`. `CameraRole` (main, sound, phone, insta360) from the file's camera or name; `AngleFinder.groups` links clips of different roles by the words they share (votes on the time difference, a quarter of a second apart at most) or, for a clip with few words, by overlapping recording times.
- A group's lead is the main camera, else the sound recorder. `shareTakes` gives the trimmer only the lead's take of a moment and files the other angles with it; `shareMarks` copies the lead's marks onto the other angles (`TrimMark.fromAngle`). Copied marks are not counted in totals or used by the rough cut.
- Where the lead was not recording, an angle keeps its own takes and marks.
- Footage rows in a group show a badge with the role and the number of angles.
- Still to do: tighten the offset against the sound (records keep no sound levels yet), angle names in settings.


### Story beats: look and placement (Kev's feedback, 16 December 2026)

- A beat line was drawn as a tinted comment and read as one more note. It is now upright with a bookmark in the margin and its name as a coloured label (`.hl-beat`, `.hl-beat-mark`, `.hl-beat-name`). Only colour, weight and an outline change, so every character keeps its width and the caret stays in step with the textarea.
- **Add this beat** writes the line where the caret is (`addBeatAt`), above the caret's line and above a `@NAME` cue or direction. It used to go under the section's heading, and above every line of the script when the caret was in the notes before the first heading, which is where Kev's went. From those notes it now goes into the first section and the script scrolls to it. `settleLooseBeats` moves one already left up there, offered in the panel's strip.

### Story shapes: click to choose, and a gallery (Kev's feedback, 16 December 2026)

- Kev clicked the shape cards to change shape: "Use this shape" did not read as a button because the beat chips above it looked the same. The whole card is now the button (`.story-shape-pick`, `aria-pressed`, a radio mark), beats are a numbered line and not chips, and the only button on the tab is the primary **Lay out these sections**.
- **Browse all 12 shapes** opens a full-screen gallery (`openStoryGallery`, a dialog made on first use): twelve shapes sorted by kind of video, each with a cartoon banner (`STORY_ART`, one small robot per story). Eight shapes and forty beat cards are new, in our own names and words.
- Scripts may hold no literal colours, so a banner's colours are classes (`sa-f-…`, `sa-s-…`) that `story_beats.css` mixes from the scene tokens. The art is the same in both themes, dimmed a little in the dark one.
- The panel lists the shape in use first and then the usual four (`panelShapes`), so a shape picked in the gallery is always in view.

### Editing in the outline's Story tab (Kev's ask, 16 December 2026)

- Kev: make the Story hierarchy editable like the Sections tab. Enter on a row adds a shot under it; dragging rows moves them in the script. No mockup: it reuses the Sections tab's field, keys and drag.
- The order changes with the Sections tab's own code (`moveScriptScene`, `moveScriptShot`, `newShotBlock`). `moveStoryRow` and `addStoryShot` add the beats on top: before the move each shot's beat is noted, the moved or new shot is given the beat of the list it went into, and `setShotBeats` makes the script say so. If the plain move already does, no beat line is touched. If not, the beat lines are written afresh, one where each run starts (under the heading for a section's first shot, above the shot otherwise), in the script's own spelling of that beat. A beat line that holds no shots yet is kept.
- Decision: a row dropped in another beat takes that beat, and the row that opened a beat leaves the beat behind for the rows after it. A drop on a beat with no rows moves nothing and only sets the beat, so a missing beat can be filled by dragging a section onto it.
- Rows changed to make this readable: a section with one shot is a row by its name and moves whole; a section with more is a row a shot.
- A click on a row still shows it in the script, but the row keeps the keyboard, so Enter adds under it and does not type into the script.

### A shape's detail in the gallery (Kev's feedback, 16 December 2026)

- Kev expected to hover over or select a shape and learn more about it, at the depth of a printed story-prompt card: a promise, the idea, steps with prompting questions, a tip, what pairs with it. Mockup agreed; he chose "click opens the detail" over hover, which flickers and does not work on touch.
- A click on a gallery card now opens its detail beside the grid (`storyDetailHTML`, `openShapeDetail`) and no longer chooses the shape; **Use this shape** in the panel does. Under 900px the detail takes the grid's place.
- `STORY_SHAPE_DETAIL` holds the writing for all twelve shapes: promise, idea, good for, less good for, a step with two questions for each beat, a tip and pairs. Our own words throughout.
- Escape closes the detail first, then the gallery. Opening moves the focus to the shape's name; closing returns it to the card.

### The outline's Story tab (Kev's ask, 16 December 2026)

- Kev: "another tab on the Outline view that shows the structure but through the lens of the storybeat shapes". Mockup agreed the same morning.
- `Sections | Story` in the outline's head. The Story tab is drawn by the lazy `story_beats.js` (`renderOutlineStory`); the page itself carries only the two tab buttons and the switch (`setOutlineTab`, key `filmcolab.outline.tab`).
- `beatOfShots` gives each shot its beat: a beat runs from its line to the next beat's line. Written inside a shot (words follow before the next shot) it starts with that shot; under a heading or between shots, with the next one. `storyStructure` turns that into rows (the shape's order), parts (the bar, in script order) and the lead before the first beat.
- `pacingNote` is one or two plain sentences: the beat that takes half or more of the video, whether the beat after it is missing, and what the last beat gets. It says nothing with fewer than two beats.
- A beat that holds the whole of a section shows the section as one row; otherwise a row a shot.

## Footage tab: saying what to do next (epic #618)

- From Kev's first try (16 Dec 2026): 28 clips, 3.5 hours, against a 53 second script that was mostly `//` notes. Everything was Unsorted and the tab did not say why.
- Empty tab: four numbered steps instead of "No footage yet".
- `footageAdvice` (Kit `Suggest.swift`): when under half the clips are filed, a banner says whether the clips have no speech, the script is far thinner than the footage, or nothing matched, and what to do.
- `suggestScenes`: a clip that says no script line gets a suggested scene from the words of the scene's titles, notes and directions (three or more distinct words, 1.3 times the runner-up; a word in several scenes counts for less). One click files it by hand.

## Story beats in the Footage tab (epic #618)

- Kev asked for the story beats view in the Footage tab (16 Dec 2026). While sorting footage the story question is "do I have the footage to tell it?", so beats are shown by footage, not as writing prompts.
- Server: `app/services/story_beats.py` reads `// Beat:` lines per `###` section; `GET .../cards/hierarchy` adds `beats` to each scene (by order when sections and scenes line up, else by title).
- Kit `Beats.swift`: `beatStatuses(sort:plan:)` gives each beat kept / unkept / none from its scene's keepers and filed clips; `missingBeatsLine`, `beatsSummary`.
- Panel: Story strip (click goes to the scene), beat chip on scene headers and in the folder menu, "Beat: ..." markers in the rough cut.
- The chosen story shape lives only in the browser, so the strip shows the beats that are in the script, not the shape's missing ones.


## The AI coach (epic #636): first build, 16 December 2026

- **Whose key.** FilmColab is public, so there is no server AI key. Each person adds their own (`ai_provider_keys`), and a call always spends the key of the person who pressed the button, never the project owner's. Server environment keys are ignored.
- **Keys at rest** (`app/services/ai_keys.py`, #158). Each key is sealed with AES-256-GCM under a data key of its own; the data key is wrapped by the master key (`AI_KEYS_MASTER_KEY_FILE`). The person's id and the provider are bound in as associated data, so a row copied to another account does not open. Keys are write-only: every response carries the last four characters at most. Adding or replacing a key asks for the password again, and the endpoints take a login session only, so an API token cannot reach them. A pasted key that fails a length check is answered with a 400 written by hand, because a validation error would echo it.
- **Gateway** (`app/services/ai_gateway/`, #159). One door, `complete(db, user, task, system, prompt, schema)`: picks the person's provider and model, checks ten calls a minute and the monthly limit, reveals the key, calls the provider, writes `ai_usage`, returns parsed JSON. Anthropic goes through its SDK (structured output, and the server-side refusal fallback on models that take it); OpenAI and OpenRouter through chat completions with a JSON schema; Gemini through `generateContent`. Provider errors become `ProviderError` with one of seven fixed messages, so no provider text or key reaches a person or a log. Models and list prices are in `models.json`.
- **OpenRouter** (#624). OAuth with PKCE: `POST /api/me/ai/openrouter/start` (password) keeps the verifier in memory for ten minutes and returns the address to visit; `/profile/openrouter` posts the code to `.../finish`, which trades it for a key and stores it like any other. The return page sends no referrer and takes the code out of the address bar.
- **The review** (`app/services/coach.py`, #626, #627). One call with the rubric (seven items in FilmColab's own words; five carry a weight in the score), the creative direction, the channel profile and its notes as the channel's rules, and the script. The answer is stored as a pass of `review` findings written by "Coach" and an `impact_scores` row, so the underlines, the Checks tab and re-review (fixed or replaced) are the ones from #457. The score is `advisory`: it does not hold the Publish steps, because a creator asking for tips should not find Publish locked. An agent's score still holds.
- **Where it shows.** A Coach button in the script's status line opens a panel in the story cards' shell; its code and styles are fetched on first open. The panel never opens or runs by itself.
- **Not verified.** The provider adapters were written from the providers' documentation and tested against stand-ins, not live accounts; `openrouter.ai` could not be reached from the build machine, so the OpenRouter model ids in `models.json` and its key check are unconfirmed.
- **Left for later.** Ask (#629), another fix (#628), stage tips (#630), cut review (#631), learnings (#632), the privacy switch and collaborator consent (#633), a custom endpoint (#634), a prompt test set (#635), streaming, and prompt caching (a review is a single call today).

## Talking to the AI coach in its panel (Kev, 18 December 2026)

- Kev asked for a chat box at the foot of the AI coach panel, to talk to Stanley directly, for example to have it help add to the script. Part of #629.
- **Server.** `POST /api/storyboards/{id}/coach/chat` (editors, session only) takes `{messages: [{role: you|coach, text}], section, selection}` and returns `{answer, script, model_label, cost_microdollars}`. `coach.chat` sends the review's context (`review_prompt`), where the caret is and the selection, then the chat; the schema has `answer` and `script` (lines to add, or empty). Usage is recorded as task `coach_chat`, even when the answer is empty. The last 20 turns are sent, each cut to 4,000 characters.
- **Nothing stored.** The chat lives in `sessionStorage` (`filmcolab:coach-chat:<id>`, last 40 messages), so there is no table and no migration. #629 asked for the conversation on the server; this is the smaller first step.
- **Panel.** The form is in the template (`#coach-chat-form`) so typing survives the panel's re-renders; `coach.js` shows it only with an AI connected and edit rights. A chat replaces the review in the panel's body, with Back to the review / Back to your chat and Clear chat.
- **The ⋯ menu above Send** (Kev: the model's name under every answer squashed the chat). It lists the provider's models (`models` on `GET …/coach`) with the current one ticked; a pick saves `deep_model` through `PUT /api/me/ai/settings`, so reviews use it too. Clear chat and a link to the AI coach settings live there as well.
- **Adding lines.** `coachInsertion(value, caret, script)` puts them after the caret's line with a blank line either side, never splitting a line; it goes through `insertEditorText`, so undo, saving, pins and both editors work.
- **Not done from #629.** Streaming, the quick model, cost so far, "Make this a note" and "Try this rewrite".

### Story shapes gallery: playing-card shape (Kev's feedback, 16 December 2026)

- Kev asked for the gallery's cards to be shaped like playing cards, with the numbered beats in a vertical list. Each card is now 14rem wide and 5:7 (`aspect-ratio` on `.story-gallery-card`; it grows only if its words need more room), the grid is centred, and the kind of video sits above the name so a long name has the whole line.
- The banner keeps its own proportions (`aspect-ratio: 320 / 96`) so no art is cut off on the narrower card. The beats read down from the foot of the card, which lines them up across a row. The Shapes tab in the panel keeps its beats on one wrapped line: it is a narrow list, not a deck.

## Final Cut panel: the storyboard's own shot pictures, and drags that explain themselves

- Kev (16 Dec 2026): the Shots tab's thumbnails were grey figures, not the storyboard's drawings. Cause: the drawings are made in the browser (`shot_thumbnails.js` + theme CSS); the panel used the old server-drawn PNG.
- Fix without a second copy of the art: a hidden page `/storyboards/{id}/panel-thumbnails` (`panel_thumbnails.js`) draws every shot with the same code and posts PNGs to the panel through the `filmcolab` message handler. `PanelModel.thumbnailPage` is a `HostedPage` that is never shown.
- Kev pressed Marks and nothing happened: it is a drag. `DragBadge` now has a grip, and a click opens a popover saying where to drag it. Same for Rough cut.
- The filing menu on a footage row is labelled "File" (it was a bare folder icon).


## Spelling in the script (from Markdown Studio)

Kev asked for Markdown Studio's spell checker in FilmColab (2026-12-18). The rules are ported from `packages/markdown-editor/src/proofing/spellCore.ts` into `app/static/js/spelling_core.js`, shared by the page and the worker: which words are checked (no acronyms, digits, mixed case, `@` cues, code, addresses or file names), the softening for possessives, curly apostrophes and sentence capitals, and the suggestion ranking (distance, then a slip of the finger, then Hunspell's order). `spelling_worker.js` loads `vendor/nspell.js` and the word lists in `vendor/dictionaries/` (en-GB, or en-US when the browser's language is en-US). `script_spelling.js` keeps what each word turned out to be, gives `drawScriptHighlight` its marks (`{ from, to, spelling: true }`, drawn as `.spell-mark` by `markedLineHtml` and by `scriptMarkClass` in the CodeMirror editor), keeps your own dictionary in `localStorage` (`filmcolab.dictionary`) and the switch in `filmcolab.spelling`. A word is not marked while the caret sits at its end after typing. A quiet line drawn as a label (`drawn()` in `highlightMarkdown`) ignores spelling marks, so it keeps its look. The right-click menu's first group (`scriptMenuSpellingGroup`) offers the spellings, Add to dictionary and Ignore, and fills in when the spellings arrive.

Not ported yet: Markdown Studio's F7 "Check spelling" dialog, the misspelt-word count, grammar, Look Up and Translate.

## Clip names and Stanley in the Footage tab (issues #675, #676, #677, epic #674)

Kev asked (2026-12-18) whether the Final Cut panel could read clip names and use AI to match footage to the plan. Clips were filed only by the script lines said in them, so unscripted footage stayed Unsorted.

- A clip that says no script line is placed by a guess (`ClipGuess`, `clipGuesses` in FilmColabKit `ClipGuesses.swift`): first a shot number in its name, numbered like the Shoot page (scene.shot), then Stanley's scene when he is at least 50% sure. Order of trust: by hand, then words, then name, then Stanley. `SceneClip.guessedBy` says which.
- Stanley reads only the words the Mac heard, never the video. `app/services/footage_brief.py` numbers scenes and shots in the prompt and turns the model's numbers back into card ids, dropping any it made up. Numbers, not ids, because a model copes better with "scene 2, shot 1"; integers with 0 for none, because not every provider's strict JSON schema takes null.
- The endpoint takes an API token (unlike the coach's review and chat, which need a sign-in) because the panel only has one. The spend is still the caller's own key and limit.
- Summaries are kept per project on the Mac with the rest of the footage library, and go to Final Cut as the clip's `<note>`, which comes first inside an `asset-clip`.



## Stanley's rubric and your channel's own rules (issue #627)

Kev asked for #627 (2026-12-18). The rubric was already in `coach.py` (#626); this makes it visible and lets the creator's rules steer a review.

- **Rules live in the profile's `notes`.** The Channel profile's Notes box is now labelled **My rules** (one per line). It was already read as the channel's rules and its placeholder was "Anything every video should honour", so no new column and nothing to move. They are the project owner's rules, so an editor's review of someone else's project uses the owner's.
- **Numbered rules, and `rule` on a note.** The prompt numbers the rules; the review schema gains `rule` (0 = none). `coach.rule_of` turns the number back into the rule's words and drops anything out of range. `script_findings.rule` keeps the words as they read then (migration `a7d3e9c1b5f2`), so editing the rules later does not change an old note. A note's `category` stays the rubric item.
- **Every request.** `coach_context` = `agent_context` + the owner's learnings (`performance.learnings_for`: their edited text, else the generated summary once any video is published). Review, comment answers and chat all use it; the answer and chat system prompts now carry the rubric too. Locked fields go first with their values, under "Fixed for this video", and are left out of the direction JSON.
- **Panel.** "What Stanley looks for" is a view in the coach panel (`coachState.view = 'rubric'`), from a link under the intro and the verdict, the intro's chips, a note's rubric chip (opens at that item) and a note's "Your rule" line. `GET …/coach` returns `rules` as a list (was a count), `own_rules` and `learnings`.
- **Not done.** Editing the rubric itself: the issue asks for it to be visible, not editable.

## The rest of the footage epic (issues #611, #612, #614, #615, #616, #617, epic #618)

Kev asked for the rest of the epic to be built, with tests (2026-12-20). One pull request, a commit per issue.

- **Multicam (#612).** Step one rides on the Marks drag (Camera Angle, Camera Name, one keyword per group). Step two is its own **Multicam** drag, so a multicam clip Final Cut does not like cannot stop the marks arriving. The multicam clip takes the lead camera's size and frame rate; every angle's clip is placed on those frames and played from its own first frame. `FCPResources` now writes formats, assets and multicam media once for both the multicam drag and the rough cut. The rough cut uses `mc-clip` where a keeper's clip is in a group. Not tried in Final Cut yet.
- **Angle names (#611).** `AngleNames` is kept in the panel's defaults for every project, because a camera is the same camera in each. The default name is never stored.
- **Sound (#611).** `SoundEnvelope` is one byte per fiftieth of a second as base64 (about 4 KB a minute) in each clip's record. `tightenLag` only moves a start it can match well (0.6 or better), within half a second of the words' answer. Old records are not read again for it: reading three hours of footage twice is a worse trade than a frame of offset.
- **Slate (#617).** A slate files a clip like a hand does (only where it says), but a hand wins. "Scene three" alone only counts in the first six words, so "in this scene three servos" is not a slate. Sound-alikes ("take to") only count after "take".
- **B-roll by time (#616).** Only `cards.filmed_at` is new on the server, set when a shot goes to Filmed and kept when it is unticked. The panel compares it with the clip's own recording time, so a camera clock that is wrong gives a wrong or no suggestion; that is why it is only ever a link to accept.
- **Timeline check (#614).** Read with `XMLParser`, primary storyline only. The check reuses the trim marks: whatever the Footage tab would have rejected and is in the cut is a leftover. Shot starts go to the existing `sequence-starts` endpoint; no schema change, the panel remembers which starts were its own.
- **Coverage (#615).** One JSON row per project (`footage_summaries`), replaced on each send; numbers only. Shots not in the project are dropped on the way in. Coverage is read against the cards as they are now, so a deleted shot or one cut from the edit drops out without the panel sending again.
- **Not done.** Whether Insta360 clips arrive reframed (#611) needs a real shoot. Looking at frames with an AI model stays with #174.

## Pictures of silent clips for Stanley (issue #678, epic #674)

Kev asked (2026-12-27) how AI could tell a story from his clips, spot gaps and cut, and chose to build #678, #680, #705, #679 with #706, then #707, in that order. B-roll has no words, so Stanley needs to see it.

- **Stills, not video.** Four JPEGs a clip, 512 pixels on the long side, taken evenly through the clip with a second's tolerance (the nearest keyframe is far quicker to read). Only clips with fewer than 15 words heard get them; a talking clip is placed by its words already.
- **Cost before sending.** Pictures cost tokens, so a brief with pictures always stops at a line saying what will go and what it will cost, from a new estimate endpoint that reuses the brief's validation and spends nothing. A brief with words only sends straight away, as before. The estimate counts 400 tokens a picture, which errs high for every provider.
- **One gateway change.** `Picture` (media type, base64, caption) can go with any prompt; each adapter puts the caption as text just before its image (Anthropic image blocks, OpenAI/OpenRouter `image_url` data URLs at low detail, Gemini `inlineData`). Captions name the clip number and time, so the model can tell which pictures are whose.
- **The server checks pictures.** Each must be base64 JPEG (starts FF D8 FF), at most 200 KB; at most 4 a clip and 32 a call. The panel batches by clips (20) and pictures (32).
- **No key, still something.** The estimate answers `connected: false` instead of failing, and the Mac's own image labels are matched to shot titles, directions and text. A label match is a guess like Stanley's (`ClipGuessSource.pictures`, `ClipBrief.onDevice`), and a brief from Stanley is never replaced by labels.

## A story drafted from the footage (issue #680, epic #674)

For a video filmed without a script, Stanley drafts the story from what the panel heard and saw: scenes, beats, and the parts of clips that tell them.

- **The script is where the story lives.** A kept draft becomes ordinary script sections, not a new kind of record, so everything that reads the script (outline, beats strip, Shoot page, teleprompter, rough cut) follows it. A talking select's words are the shot's words: the Footage tab finds the take by its words like any scripted shot. A B-roll select is a `! B-ROLL` shot.
- **`// Clip:` lines link a shot to its footage.** `// Clip: NAME m:ss(.s)-m:ss(.s)`, the name with spaces as underscores. It is a note, so it takes no time and the teleprompter skips it, and it survives editing in the web script. The panel files silent clips named there (only once, when the outline comes back after writing, and only clips not already filed) and the rough cut cuts a filed clip to the part named, instead of the shot's planned length.
- **Look before writing.** The draft comes back to the panel and nothing is stored on the server; the editor renames scenes and takes out selects or scenes, then adds the story after the script or replaces it. Replacing keeps the old script as a version (a script never saved since #295 is saved first so there is a version to go back to). The script's `// Title:` line is kept.
- **Deep tier, cost first.** A draft reads every clip at once (at most 60, 3,000 characters of timed words each), so it uses the deep model and always shows the estimate first. Silent clips with no summary are pointed out, since Stanley only knows what is in them from #678's pictures.
- **Shapes in two places.** The 12 story shapes live in `story_beats.js` for the web; `footage_story.SHAPES` repeats them for the prompt, and a test reads the JS file so the two can't drift.
- **Checked, not trusted.** Clip numbers out of range are dropped, times are kept inside the clip, selects under half a second and scenes left empty are dropped, and titles lose anything a script line would read as markup.

## Gaps in the footage, as pickup shots (issue #705, epic #674)

None of the editing tools we looked at can say what footage is missing, because none of them holds the plan. FilmColab does.

- **What the model sees.** The plan with each scene's beats and, for every shot, the names of the clips the panel filed under it ("Footage: none" when there are none), then every clip's summary and timed words, as for the story draft. Shot numbers in the prompt; ids in the answer, anything out of range dropped.
- **Four kinds of gap.** Said but not shown, a missing story piece (hook, establishing shot, ending, an empty beat), a jump cut that needs a cutaway, and a planned shot with nothing filmed. Kinds are fixed in the schema so the panel can label them.
- **Pickups are ordinary shots.** A kept gap becomes a shot card after the shot it names (or first in its scene), with `shot_status` `pickup` and the reason as `shoot_note`, so the Shoot page shows it with no new screen. Its text is a `// Pickup:` note, so it takes no time in the script. Cards are added directly and merged into the script once (`merge_card_changes`), as a card added on the storyboard would be. Gaps after the same shot keep their order. The project's card limit applies.
- **Nothing written before the editor chooses.** The list comes back to the panel with every gap ticked; only the ticked ones are sent.

## Best takes, and B-roll over the line (issues #679 and #706, epic #674)

- **Best takes are a suggestion.** Only lines with a keeper and at least one complete repeat are sent; false starts are already out. The model sees words with pauses written in and a pace, because stumbles and dead air are what make a take worse and a transcript alone hides pauses. Quick tier: it is many short comparisons. Using a pick goes through the same `keep(_:in:)` as a click in the Takes tab, so a pick is a hand choice from then on, and a line already chosen by hand is not ticked.
- **No cost step for best takes.** Like Ask Stanley's words-only brief, it is cheap words only; the cost is said afterwards.
- **B-roll over the line.** A story draft puts B-roll as its own shot after the talking it shows. Cutting to it would drop the voice, so the rough cut lays a filed clip from a `B-ROLL` shot over the spoken piece just before it, ending with that piece (`RoughCutOverlay.at`), from the part named on its `// Clip:` line (`RoughCutOverlay.start`). Only B-roll shots, only straight after a spoken piece in the same scene, one per piece; anything else stays in the cut. `roughCut(bRollOver:)` can turn it off.

## Refined cut (issue #707, epic #674)

- **Tightening from words, on the Mac.** Everything a refined cut takes out is found from the transcript the Footage tab already has: no AI call and no cost. Dead air, long pauses and fillers are the bulk of what a first tightening pass removes, and they can be found exactly.
- **Every change can be turned off,** by kind or one at a time, with its reason. A new drop turns all changes on; changes found as more clips are read start on, and ones turned off stay off.
- **A new project, never an edit of theirs.** The refined cut is dragged in beside the dropped project, so the two can be compared.
- **Connected clips follow their words.** B-roll and music connected to the storyline move with the time they sat over; parts over a cut go, so B-roll never covers the wrong line.
- **Target length is reported, not forced.** The panel says how far over target the refined cut is and which scenes run well over plan (more than a quarter over, plus two seconds). Cutting lines changes what the video says, so it stays the editor's call.
- **Limits.** Multicam clips come back as plain clips of the seen angle; titles and effects are not carried.

