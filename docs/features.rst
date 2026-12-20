Features
========

Storyboards
-----------

Storyboards are the central workspace in MarkdownFilm. Each storyboard contains
cards organized into scenes and shots, providing a visual layout for planning
film productions.

- Create, edit, and delete storyboards (on the project chooser the edit and
  delete buttons appear when you hover over or tab into a card; touch screens
  always show them)
- Share with collaborators as editors or viewers (see *Sharing* below)
- Real-time collaborative editing via WebSockets

Getting started
~~~~~~~~~~~~~~~

Creating an account signs you in straight away (the register response carries
the same token as logging in) and asks one question, "What's your next
video about?", at ``/welcome``. **Start writing** makes the project and opens
it with the cursor in the script. An account that already has a project skips
the question; an invitation link (``?next=``) is followed instead.

Both the welcome page and **New project** ask what to **Start from**: a blank
script, or a template made for YouTube (Tutorial, Build video, Review, Short and
Livestream run-of-show). A template is a real script with a section per part of
the video, a shot or two in each, one example line, and ``//`` notes saying what
the section is for, so the format is learned by editing it. It also fills the
project's format, hook style and target length.

To reuse your own channel's format (intro wording, sponsor slot, outro), open
**Edit details** on a project and press **Save as a template**. It keeps the
script as it is now and the project's format, hook style and target length, and
appears under Start from with a Delete button. Projects started from a template
keep their script when it is deleted.

**New project** on the Projects page opens with the Title field focused, and
Enter makes the project and opens it. When the plan has no room for another
project the count says so quietly ("1 of 1 on the Free plan"), and the
"You have used every project on your plan" notice with its Upgrade link shows
when you press New project.

Project chooser
~~~~~~~~~~~~~~~

The **My Storyboards** page lists every project you own or collaborate on.

- **Edit details** opens an *Edit project* dialog for the title,
  description and what kind of video it is: format (tutorial, review, build,
  explainer, walkthrough, showcase or other), series, topic tags, target
  length (minutes:seconds), hook style and a publish-by date. The tile updates
  without a reload. The same dialog opens from the project page's **Edit
  details** and updates the page title in place.
- A tile shows the format and series, the planned length and publish date,
  and the topic tags. **Find a project** above the tiles narrows them as
  you type, by name, series, tag or format; press ``/`` to reach it.
- **Delete** (trash) asks in a dialog that names the project and warns that
  deleting is permanent.
- **Archive** (box) hides a project from the list without deleting it. Open
  the **Archive** row at the side to list archived projects, each with
  **Unarchive** in its menu. The delete dialog offers **Archive instead**, and the
  project page's "..." menu has Archive/Unarchive too. Archived projects still
  open from a link and still count towards your plan's storyboard limit.
- **Folders** sit in a panel on the left: a tree of your folders with a
  count of the projects in each, plus *Shared with me* for projects other people own. Click a
  folder to show its projects; *All projects* shows everything. **New
  folder** creates one inside the selected folder; hover a folder to rename
  it inline or delete it (its projects move back to *All projects*, nothing is
  deleted). Drag a project card or tree entry onto a folder to file it, drag a
  folder onto another to nest it, or use **Move to folder** on a card. The
  panel can be collapsed, and the chooser remembers your folder and panel.
- Rename, archive and delete are owner-only. Shared projects show your role (editor or
  viewer) instead, and the editor hides those menu items from collaborators.

Sharing
~~~~~~~

**Options → Share** on the storyboard page opens the Share dialog.

- The owner types a **username** (``sam`` or ``@sam``) or an **email
  address**, picks **Editor** or **Viewer** and clicks **Invite**. Someone
  with an account gets access straight away.
- An email address with no account gets an **invitation link** instead. It is
  emailed when email is set up on the server; otherwise the dialog says so
  and the owner sends it with **Copy link**. Pending invitations are listed
  with their expiry and can be revoked. Inviting the same address again
  replaces the link.
- The link opens an invitation page showing who invited you to what. Logged
  in, **Accept and open** joins and opens the storyboard. Logged out, **Create
  account** and **Log in** bring you back to the invitation afterwards. Links
  work once and expire after ``INVITATION_EXPIRE_DAYS`` (14 by default).
- The owner can change anyone's role or remove them; a removed person's open
  editor and teleprompter close at once. Editors and viewers see the list and
  can **Leave project**.
- **Editors** can change the script, cards, characters and notes.
  **Viewers** get a read-only page marked *View only*: they can read,
  comment, export, see lists and run the teleprompter, but the script and
  notes can't be typed in, cards can't be dragged and the add, edit and
  delete controls are hidden.
- Ownership can't be given away: only the person who created a storyboard can
  rename, archive, delete or share it.

Workflow board
~~~~~~~~~~~~~~

**Workflow** in the top bar shows every project you can open (archived ones
are left out) in a column for its stage: Develop, Script, Storyboard,
Rehearse, Shoot, Edit, Publish and Learn. New projects start in Script. A tile
shows the scene strip, the format, the publish-by date and how many shots the
project has. Owners and editors drag a tile to another column, or choose
**Move to** from its "..." menu (the keyboard and touch way); viewers see the
board only. Filter by folder (folders inside it count too, plus *Shared with
me*), format and series. On a phone the board is a list grouped by stage,
without the empty stages. Each move is logged with who made it and when, so
time spent in each stage can be shown later.

When a video is finished, its owner chooses **Archive** from the tile's "..."
menu. An archived project leaves the board and the Projects page but is not
deleted: turn on **Show archived** to see archived projects (dimmed) and
choose **Unarchive** to bring one back. The Projects page has the same
Archive item, and lists archived projects in its **Archive** row.

Performance dashboard
~~~~~~~~~~~~~~~~~~~~~

**Performance** in the top bar compares the published videos of every project
you can open (each project's main video). The bars show each group's median
against the channel median (the dashed line), grouped by format, series, tag,
length band or hook style, for views at 7 or 28 days, average viewed,
click-through rate or subscribers gained. A group with fewer than five
measured videos is grey and marked too few to judge. Below, the table lists
each video with its format, length, publish date and numbers; click a
heading to sort, and a project's name to open it. **Export CSV** downloads
the table. The numbers come from each video's Stats (see Published videos).

**Learnings for agents**, on the same page, is a plain-text summary of what
the numbers say (best and weakest formats, lengths and hook styles with how
many videos each is based on, and the top videos). AI agents read it over MCP
before planning a video. Edit it and **Save wording** to send your own
wording instead; **Use the summary** goes back. With fewer than five measured
videos it says there is not enough data to judge.

Stage bar and next step
~~~~~~~~~~~~~~~~~~~~~~~

In the top bar of every project page (the script, the shoot list, the Edit
page and the workflow map) a switch shows the video's stages in order: Script,
Storyboard, Rehearse, Shoot, Edit, Publish and Learn. The place you are is the
pressed segment, finished stages have a tick, a dot marks the stage the next
step is in, and each one links to the page where its work happens: the
teleprompter for Rehearse, the shoot list for Shoot (with how many shots are
filmed), the Edit page for Edit, published videos for Publish and the
video's numbers for Learn. Below 1200px the switch is one button that names
the place you are and opens the stages as a list.

On the project page **Script** and **Storyboard** switch the view. Script
shows the script with the storyboard sheet under it. Storyboard gives the
shots the whole window and folds the script to one line with its counts and
**Show the script**. The view is remembered for each project on this device.

On the right, one button names the next unfinished step, such as **Next: Read
it through**, **Next: Film 6 shots**, **Next: Send to Final Cut Pro** or
**Next: Link the published video**. It moves on as steps tick, including the
ones FilmColab ticks itself. The arrow beside it shows how many steps are done
and opens the workflow map.

The project's "..." menu holds every other tool: Share, Teleprompter,
the exports, and Edit details, Archive and Delete. The
"Live" mark shows only while someone else is in the project; "Offline" always
shows.

Writing style and shot kinds
~~~~~~~~~~~~~~~~~~~~~~~~~~~~

A project is written in one of two styles, which change the editor's menus and
words but never how the script is stored:

* **YouTube**: ``### Hook`` starts a section with any name, no INT. or EXT.
  needed. The ``/`` menu leads with Section, Talking head, B-roll, Screen
  recording, Top-down, Close-up, On-screen text, B-roll cue and Note, and the
  Characters panel is called Presenters.
* **Film**: the screenplay menu, with scene headings such as
  ``### INT. PLACE - DAY``, transitions and parentheticals.

Choose a project's style in **Edit details**, and the style your projects use
by default on your Profile. Left to itself, FilmColab tells from the script: a
scene heading starting INT. or EXT. means Film, anything else YouTube, so
existing screenplays look as they did.

The ``!`` line names the shot's kind: ``! TALKING HEAD`` (or TO CAMERA),
``! SCREEN RECORDING``, ``! B-ROLL`` (or CUTAWAY), ``! TOP DOWN``, ``! CLOSE
ON THE BOARD`` and the film framings such as ``! WIDE SHOT``. The kind picks the
shot's placeholder picture, sets the Shot type list in Edit shot, shows on the
shot's card and on the shoot list, and goes to Final Cut Pro as a keyword on
the clip and a "Kind:" line in its note.

Inside a talking-head shot, ``// B-roll: servo close-up`` and ``// On screen:
Parts list`` are one-line cues (so is ``// Slide:``, see `Slide cues`_): they stay with the shot, show on the shoot list
and in the clip's note in Final Cut, and are left out of the teleprompter and
the timing like other ``//`` lines.

Your own picture on a shot
~~~~~~~~~~~~~~~~~~~~~~~~~~

A shot can show a real picture in place of the drawing: a screenshot of the
code, a photo of the bench, a render or a sketch. Three ways to add one:

* **Paste**: copy a screenshot, point at a shot card (or click it) and paste.
* **Drop**: drag a picture file onto a shot card.
* **Choose**: in **Edit thumbnail**, press **Use your own picture**. On a
  phone this offers the camera. A picture pasted while the shot's editor is
  open goes on that shot when you save.

JPEG, PNG, WebP and GIF pictures up to 15 MB are taken. They are turned the
right way up and made smaller (1920 pixels on the long edge) before they are
kept. **Remove picture** or **Reset to automatic** brings the drawing back.
Everyone who can see the project sees the picture; only editors can change it.
The picture is also the still for that shot in the Final Cut export.

Characters from the script
~~~~~~~~~~~~~~~~~~~~~~~~~~

The Characters tab (Presenters in the YouTube style) fills itself as the
script is saved. Everyone with an ``@NAME`` line is listed with how many shots
they are in and how long they speak; when one person does all the talking it
says so, for example "Kev speaks in every shot". In the Film style a name
written in capitals in an action line counts too, the screenplay way of
bringing someone in (``MARA, 30s, grabs a mug``), so people who never speak are
listed as well. Capitals that are not people, such as INT, CUT TO, USB or GPIO,
are skipped. ``@KEV``, ``Kev`` and ``@KEV (V.O.)`` are the same person.

When the script stops naming someone it added, they go. Anyone you added or
edited yourself stays. Renaming someone keeps the old name as another name for
them, and **Merge with** in a character's editor joins two names for one
person, such as BOB and ROBERT, with every shot either was in. Deleting a name
found in capitals stops it being found again; an ``@`` line brings it back.

Breakdown
---------

**Breakdown** is the first choice on the Lists tab. It reads the script in
your browser and lists the things it names, without sending the script
anywhere and without an AI model:

* In the YouTube writing style the groups are **Parts**, **Tools** and
  **Software and files**. In the Film style they are **Props**, **Wardrobe**,
  **Vehicles**, **Animals** and **Set**.
* Each thing shows the shots that name it, and whether it is only said aloud
  or only in a screen recording.
* **Add** writes a line of the thing's kind, such as ``// Part:``, ``// Tool:``
  or ``// Wardrobe:``, into each of those shots, so the lists fill up. **Add all** does a whole group. Undo takes the
  lines out, as does **Take out of the script** in the thing's menu.
* **Dismiss** (the cross) removes a suggestion for good; **Show dismissed**
  brings one back.
* The ``...`` menu renames a thing (give it the name of another to merge the
  two) or moves it to another group.
* **Add by hand** is for something the scan missed.

The list is a set of suggestions: it finds most things a script names and a
few that are not things at all, so read it through. It is scanned again each
time the script is saved. The rules are in ``app/static/js/breakdown.js``.

Tagging words in the script
---------------------------

The scan misses things and you know better, so any words in the script can be
tagged by hand:

* Select the words and press **Tag as** under the selection, or press
  **Alt+T**. With nothing selected, Alt+T tags the word the cursor is in.
* Pick a kind with a click or its number. The YouTube style offers Part, Tool,
  Software or file and Prop; the Film style offers Prop, Wardrobe, Vehicle,
  Animal and Set piece.
* The tag is a line in the shot, such as ``// Tool: soldering iron`` or
  ``// Wardrobe: red raincoat``. You can type these lines yourself. Because
  they are part of the script they follow undo, versions and export.
* Everywhere the script says a tagged name it is tinted in the colour of its
  kind, plurals included. The **Tags** button in the status line hides and
  shows the tints, and a legend beside it names the kinds in use.
* Alt+T on a tinted name offers the other kinds, and **Remove the tag**.

Tagged things show in Breakdown as "In the script", and fill **What each scene
needs**, **Everything to bring** and the shoot list's **What to bring**, each
under its own kind. The rules are in ``app/static/js/script_tags.js``.

Your own categories
~~~~~~~~~~~~~~~~~~~

Each writing style starts with its own categories: parts, tools, software and
props for YouTube; props, wardrobe, vehicles, animals and set pieces for film.
A project can change that set:

* **New category** at the end of the Tag as menu asks for a name and one of
  eight colours, then tags the selected words with it. Its lines start with
  its name, such as ``// Camera gear: overhead rig``. A project has up to
  twelve of its own. A name is up to 24 letters, numbers and spaces, and
  cannot be a word the script already reads, such as Props, Note or B-roll.
* **Categories**, beside the legend, lists every category with how many things
  it tags and a switch. Switch off the ones you do not use and they leave the
  Tag as menu and stop being suggested in Breakdown; anything already tagged
  with them stays tinted and on the lists. Switch on one from the other
  writing style, such as Wardrobe in a YouTube project.
* The pencil beside one of your own renames or recolours it, or deletes it.
  Renaming rewrites its lines in the script, as one change Undo takes back.
  Deleting leaves its lines in the script as plain comments.
* Your own categories have a group in Breakdown and a heading in **What each
  scene needs** and **Everything to bring**, and a column or a kind in their
  CSV files.

When you change a project's writing style, FilmColab offers to move its props
to parts (to YouTube) or its parts to props (to film). It is an offer: choose
Cancel and they stay as they are.

Story cards
-----------

**Story**, beside Outline under the script, opens a panel of helper cards for
telling a better story. Nothing in it uses AI.

* A **card** is one idea, such as Hook, Stakes, Setback, Turning point or
  Payoff, with a question to answer and an example. The example is from a
  maker video, or from a drama when the project's writing style is film.
* **Add this beat** writes a line where the caret is, such as
  ``// Beat: Setback``, on a line of its own above the line you are on. It
  steps above a ``@NAME`` cue so it never parts the cue from its words. With
  the caret in the notes above the first heading it goes into the first
  section and the script scrolls to it, and a beat that was left up there can
  be moved with **Move to** in the strip. In the script a beat has a
  bookmark in the margin and its name as a coloured label, so it does not
  read as one more note. It is a comment: it stays out of what
  you read, the teleprompter and the PDF. **Remove** takes it out again. You
  can also type the line yourself, with any name.
* A **shape** is a short list of beats in order. The strip at the top of the
  panel shows which beats of the chosen shape the script has, says what is
  missing, and a beat in it takes you to its line. The suggested card is the
  earliest missing beat that belongs about where you are writing. **Not now**
  puts it off until the page is opened again.
* The **Shapes** tab lists the shape in use and the usual four. Click a shape's
  card to use it; the card is the button, and the one in use has a filled
  mark. **Lay out these sections** adds a section for each
  missing beat, with the card's question as a note to write against. Each goes
  in front of the section that holds the next beat you already have, so the
  story stays in order. The chosen shape is remembered in the browser, per project.
* **Browse all 12 shapes** opens the gallery over the whole page: every shape
  as a playing card with a cartoon banner and its beats listed down it, and filters for Builds,
  Explainers, Reviews, Challenges and Stories. Click one to read about it:
  a panel opens beside the grid with what the shape promises, the idea
  behind it, what it is good and less good for, a step for each beat with two
  questions to answer, a tip, and the shapes that go well with it. **Use this
  shape** in the panel chooses it. Escape closes the panel, then the gallery;
  **Done** closes the gallery. The twelve are Problem, attempt, setback, fix (the start
  for a YouTube project); Third time lucky; Before and after; How it works;
  Question and answer; Myth or fact; Head to head; Against the clock; Three
  acts (the start for film); There and back; The big reveal; and What I got
  wrong. Each beat of each shape has its own card. A banner's colours are
  classes mixed from the design tokens in ``story_beats.css``.
* The Outline has a **Story** tab beside **Sections**. It shows the same
  script through the chosen shape: a bar of how much of the video each beat
  takes, then the shape's beats in order, each with when it starts, how long
  it runs and the sections and shots in it. A beat runs from its line to the
  next beat's line; one written inside a shot starts with that shot, and one
  under a heading or between shots starts with the next. A missing beat is
  dashed, with its card's note, and the first one offers to add itself where
  it would fit. **How it is paced** says in a sentence or two where the time
  goes. **Change** opens the gallery. A row takes you to its place in the
  script. The tab is remembered in the browser.
* The Story tab can be edited like the Sections tab. Click a row and press
  **Enter** to add a shot under it: type its name, Enter for the next, Esc to
  stop. Drag a row to move it in the script. A section with one shot moves as
  a whole, heading and all; a shot of a longer section moves alone and joins
  the section it is dropped in. Dropped in another beat's list it takes that
  beat, and dropped on a beat with no rows (a missing one too) it stays where
  it is in the script and only takes the beat. Every other shot keeps its
  beat: when a move would change that, the beat lines are written afresh,
  one where each run of a beat starts.
* Beats show on their section's row in the Outline, with the suggested one in
  a dashed outline while the panel is open.

The cards and rules are in ``app/static/js/story_beats.js``, which is fetched
when the panel is first opened. "Beat" cannot name one of your own tag
categories.

What each scene needs
---------------------

Two lists on the Lists tab are read from the ``@NAME`` cues and the tag lines
of the script (``// Part:``, ``// Prop:``, ``// Tool:`` and the rest), whether
you typed them, tagged them or added them from Breakdown:

* **What each scene needs** (sections, in the YouTube style) is a breakdown
  sheet: one block for each scene with who speaks in it and what it needs of
  each kind, in script order.
* **Everything to bring** lists each thing once, by kind, with how many and the
  shots that need it, and a box to tick as you pack.

Both download as CSV. The **shoot list** shows **What to bring** above the
shots: the parts and props of the shots still to film. A thing drops off the
list once every shot that needs it is filmed.

Props
-----

A prop is a ``// Prop:`` line inside a shot, so it travels with the script
through versions, undo and export::

    ! CLOSE ON
    // Prop: crowbar
    // Props: torch, walkie-talkie x2

* **Edit shot** has a Props field: type a name and press Enter, set how many,
  or remove one. It offers the props other shots already use. The field edits
  the ``// Prop:`` lines in the shot's script, and typing those lines by hand
  does the same thing.
* The ``/`` menu has **Prop**.
* ``x2``, ``(x2)`` or ``2 x`` gives a number. Several props can share a line,
  separated by commas.
* The **Props list** on the Lists tab, the shot list, the shoot list and the
  Final Cut companion all show them. Props assigned through the API still
  appear, joined by name.

The rules are in ``app/services/script_props.py`` and
``app/static/js/script_props.js``; both are tested against
``tests/fixtures/script_props.json``.

Lists for a creator
~~~~~~~~~~~~~~~~~~~

The Lists tab has the crew's lists (shot list, call sheet, props and
locations) and four built from the script for filming on your own:

* **B-roll to capture**: ``! B-ROLL`` shots and ``// B-roll:`` cues, each with
  the line it covers.
* **Screen recordings**: ``! SCREEN RECORDING`` shots, named by their ``##``
  title, such as ``## Thonny``.
* **Graphics and on-screen text**: ``// On screen:`` and ``// Slide:`` cues
  and shots that name a graphic, title card or lower third.
* **Parts and links**: ``// Part: BME280 sensor - https://…`` and ``// Link:``
  lines, and links written as ``[Raspberry Pi Pico W](https://…)``. **Copy for
  the description** copies them as plain text, ready to paste under a video.

Each row has a tick box; ticks are kept in your browser. The lists read the
script each time, so they change as you write, and each downloads as CSV. In
the YouTube writing style these lists come first.

Workflow map
~~~~~~~~~~~~

Every project has a workflow map (the steps count on the project's stage bar,
or on its workflow board tile): the steps from idea to
published, stage by stage, left to right. Each step shows whether it is to
do, running, waiting for you, done or skipped, who did it and when, a note,
and a link to what it produced or the page where it happens. Tap the circle to
tick a step; the "..." menu marks it running, waiting or skipped and adds a
link or a note. Viewers see the map only.

Some steps tick themselves: the read-through when the teleprompter reaches
the end, filming when every shot is marked filmed, sending to Final Cut Pro
when you export FCPXML, editing when a cut you uploaded is ready to play,
and uploading when you link the published video. Once a cut has a review
link, two client steps join the Edit stage: **Send the cut for review** ticks
straight away, and **Work through the review notes** ticks when every note
on the newest cut is done or set aside. Projects you already have pick these
up without losing ticks; a template of your own gets them only if it has
them. Agent steps (research, drafting, titles, the YouTube thumbnail and so on)
appear once an AI agent works on the project.

**Steps** on the workflow board changes the steps new projects start with:
rename, reorder, add or remove steps in each stage, or go back to the default.
Projects you already have keep their steps.

Shot colours
~~~~~~~~~~~~

Give a shot card a soft background colour to group shots by eye: the shots
that need the drone, say, or the ones still to rewrite. Pick one of eight
pastels (Rose, Peach, Lemon, Mint, Aqua, Sky, Lavender, Sand) under
**Colour** in the shot's "..." menu or in **Edit shot**; **No colour** takes it
off. The colour belongs to the card, not the script, so it stays when you edit
the shot's words. Everyone on the project sees it, in light and dark.

Shot status and the shoot list
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Each shot is **Planned**, **Filmed** or **Edited**, with an optional note
such as "take 3 is the one". Change it from the shot's "..." menu; filmed and
edited shots get a badge, and scene markers and the status bar count how many
shots are filmed. The workflow board shows the same count.

**Shoot** on the project's stage bar opens the shoot list, a page made for a phone on
set: every shot with its camera direction, script, cast and props. Tap the
circle to mark a shot filmed (tap again to undo) and type a note under it.
Group the list by scene, by location or **by setup**, and hide what is filmed.
By setup puts every talking-head shot together, then top-down, screen
recordings, B-roll and the rest, so each camera setup is filmed once; each
group shows how many shots it has and how long they run. The choice is
remembered on that device. A shot with no title of its own shows its first
words. Screen recordings and voice-over shots are ticked as recorded rather
than filmed. **Read on teleprompter** under a shot opens the teleprompter at
that shot, and moves any teleprompter already open, such as the paired phone.
Changes show up on everyone's screen at once. Viewers can read the list but
not mark it.

In Final Cut Pro exports, a filmed shot's marker is a to-do and an edited
shot's marker is a completed to-do, with the note. The shot list exports add a
Status column.

Hierarchical Scene/Shot Model
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Each section's shots sit under its head: a square in the section's colour,
its number, name and time. Features include:

- Point at a section, or tab to it, for its "..." menu: Add shot, Rename,
  Edit and Delete. On a touch screen the "..." is always there
- Add a shot from the dot beside a card, from the section's menu, from "Add
  a shot" in an empty section, or by typing ``!`` in the script
- A shot named only by its ``!`` line is shown in sentence case ("Shot",
  "Talking head")

- Shot cards show the title once and the shot's length in the footer (the
  default length, greyed out, when none is set)
- Drag-and-drop reordering of scenes and shots
- Move shots between scenes
- Collapsible scenes for focused viewing
- Automatic lazy migration from flat card lists to hierarchical structure

Panels in the Storyboard Sheet
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

The panels are tabs in the storyboard sheet's bar, beside Shots, on a
computer, a tablet and a phone:

- The sheet has three tabs: Shots, Lists and Notes. One shows at a time;
  pick Shots to go back to the shots
- A film project also has a Characters tab. In the YouTube style, Presenters
  is a choice in Lists
- A Comments tab, with the number of open comments, appears once the project
  is shared or has a comment. Before that, Comments is in the "..." menu
- **PDF** is a tab after Notes: the script as a PDF, with the Screenplay and
  Two-column layouts. **Script as a PDF** in the "..." menu opens the same tab
- Picking a tab raises the sheet if only its bar is showing
- Drag the sheet's bar to give a panel more or less room
- Alt+1, Alt+2 and so on open the tabs on show, in order, and the arrow keys
  move along them
- On a phone the row of tabs scrolls sideways
- The tab on show is remembered between visits
- The PDF tab renders the script again each time it is opened, so it always
  shows the script as it stands; **Render** refreshes it while the tab is open

**Notes** is for talking points and things to remember, typed from wherever
you are in the script. They are kept in the script itself, at the end, out of
the way of the writing, as ``//`` lines under a ``// Notes`` line::

    // Notes
    // - Mention the servo kit
    // - Sponsor read before the build

Typing in the tab changes those lines without moving your place in the
script, and typing them in the script shows in the tab. Like every ``//``
line they take no time, make no shot and stay off the teleprompter and the
script PDF, and they are never part of the last shot. Sections added or moved
from the outline or the storyboard go above them. Move the block anywhere in
the script and the tab still finds it; scripts that had their notes at the
top had them moved to the end once.
Notes kept on a project before this move into the script the first time an
editor opens the tab. The edit companion in Final Cut Pro lists them as
project notes.

Markdown Script Editor
----------------------

MarkdownFilm uses a markdown-based script format with syntax for:

- ``### INT. LOCATION - DAY`` -- Scene headings
- ``@CHARACTER`` -- Character cues with dialogue
- ``(parenthetical)`` -- Acting directions
- ``>> CUT TO:`` -- Transitions
- ``! CLOSE ON`` -- Camera/shot directions
- ``// Comment`` -- Comments (ignored in output)
- Front matter for metadata (title, resources, locations)

The script is kept exactly as you type it, comments included: it is the
project's source of truth, and the scene and shot cards are built from it.
Changing a card in the storyboard pane writes the change back into the script
and leaves the rest of the text alone. Every change is also kept on this
device until it has saved, so if the browser crashes or you are logged out,
opening the project again offers to restore it. Undo and Redo in the project's "..." menu,
or Ctrl+Z and Ctrl+Shift+Z, step through your typing and the edits made for
you. When someone else's change arrives while you work, Undo still takes back
only your own edits and leaves theirs in place.

The storyboard, timeline and counts are drawn from the script as you type,
before it saves. Adding a scene or shot, renaming one in place and saving the
card editor all change the script text, so the script stays the one record of
what you wrote. Each card keeps its picture, status and comments when you type
scenes above it, because cards are matched to the script by what they say
rather than where they stand.

The history button at the end of the line under the script lists earlier versions, with who saved
each and when. Saves within five minutes of each other share one version, and
the last 50 are kept. Picking a version shows the lines that restoring it would
add and take away; restoring it keeps the current script as a version too, and
Undo in the script takes the restore back.

**Import a script** in the project's "..." menu brings in a script written
elsewhere: a Fountain file (``.fountain``, or Fountain saved as ``.txt``) or a
Final Draft file (``.fdx``). Scene headings, character cues, parentheticals,
dialogue, transitions and notes come across as the lines above, and a line
such as ``CLOSE ON THE ENVELOPE`` becomes a shot. Before anything changes you
are told how many scenes, shots and characters were found. Importing over a
script replaces it: the script as it was is kept in History, and Undo puts it
back. The file is read in your browser. PDF files are not read.

The editor supports syntax highlighting and real-time sync between the markdown
source and the visual card view. If a scene heading is followed straight by
dialogue or action, the editor adds a ``! SHOT`` marker after the heading for
you, both when you paste a script and as you type. Text that is in no shot,
such as paragraphs written above the first scene heading, gets a ``! SHOT``
line when the script saves, so it shows on the storyboard and the teleprompter.

A script written as plain headings and paragraphs (``# Hook``, ``# Intro``)
shows "This text isn't in a scene yet." under the editor with a **Make scenes
from headings** button: each heading becomes a scene and each paragraph a
shot, and Undo puts the text back. The teleprompter reads a script with no
``@`` character cues as plain text.

A shot's ``## Title`` can go on the line above its ``!`` marker or below it:
``## Hook`` then ``! CLOSE ON`` names the close-up "Hook". A title straight
after a marker always belongs to that marker's shot.

The line under the script shows how many words it has, how long they take to
say against the project's target length ("2m 45s of your 8m target", or "1m
10s over"), the time of the shot the cursor is in or of the words you have
selected, and whether the script is saved: Saved, Saving…, "Not saved,
retrying" after a failed save (tried again three times), or "Offline, kept on
this device". Timings use the project owner's reading speed, set on the
Profile page in words a minute (150 until they set it); shot lengths on cards,
the timeline and the shoot list follow it once the script next saves.

A shot's length is worked out from its words at the same reading speed, plus
a second either side (3s at least). You don't type it: the Length field in
**Edit shot** is blank, shows the worked-out length under it and follows the
words as you type. Type a number there to set your own length, which goes in
the script as a ``// Duration: 12s`` line and shows on the card with a pin;
clear the field to hand the length back to the words.

Typing ``/`` at the start of a line (or after a space) opens a menu of script
elements: scene heading, shot, shot title, transition, action, dialogue,
parenthetical, comment, note, duration and separator, plus a dialogue entry for
each character in the storyboard. Keep typing to filter (``/dia``, ``/int``,
``/kev``), use the arrow keys to move, and Enter or Tab to insert; Escape
closes the menu and leaves the ``/`` as typed. The inserted markdown has its
placeholder selected (for example ``INT. LOCATION - DAY``) so you can type over
it, and elements that need a blank line above them, such as action after
dialogue, get one. The menu also works in the card editor's script field.

Tab writes what comes next, as in a screenplay app. On an empty line a faint
hint says what Tab will offer. After a scene or section heading, Tab lists the
shot types; after a shot, the characters (presenters in the YouTube style),
action or a new character; after a character's name, it starts their dialogue
on the next line; after dialogue or action, the other speaker, the same one,
more action, a new shot or a new section. When only one thing fits, Tab writes
it; otherwise pick from the list with the arrows and Enter or with the number
keys, or keep typing to filter it. Tab inside a line, Shift+Tab and Tab with
a selection behave as before. Phones and tablets without a keyboard don't show
the hint.

Typing ``@`` at the start of a line (or after a space) lists the storyboard's
characters, plus any other dialogue cues already in the script, and filters as
you type (``@ka``). Picking one at the start of a line writes the dialogue cue
(``@KATE``) with the cursor on the line below, ready for the speech; picked
mid-line it becomes an inline ``@KATE`` mention. Choosing **Dialogue** from the
``/`` menu opens the same list. If no character matches, the list hides so you
can type a new name.

Comments
~~~~~~~~

Comments are pinned to the script, as in Markdown Studio. Put the cursor on a
word or line in the markdown editor, or select some text, and the Comments tab
shows what a new comment will be pinned to (with a cursor, choose **Word** or
**Line**). With nothing picked, the comment is on the whole storyboard.

- Commented text is highlighted in the editor; clicking it opens its thread,
  and clicking a thread's quote selects the passage
- Pins follow the text as the script is edited, and are saved as you type
- A thread whose text was reworded is marked *edited*; one whose text was
  deleted is marked *removed*
- Threads are listed in script order, take replies, and can be resolved
  (which hides the highlight) and reopened

On a wide screen (1100 pixels and up) the comments sit in a column to the
right of the script, opened with **Comments** in the script's status line,
and the sheet has no Comments tab:

- Each thread sits level with the line it is pinned to and scrolls with the
  script. The thread in use keeps exactly to its line; the others make room
- The column shares that side with Story and the AI coach, one at a time.
  While it is closed, a line with open comments carries a small count; click
  it to open the column on that thread
- A narrower window or a phone keeps the Comments tab in the sheet

**Ask AI coach** on an open thread has the coach answer the comment (epic
#636). It reads the script, the words the thread is pinned to and the replies
so far, on the AI account of the person who asks, and its answer is added to
the thread as a reply marked **AI coach**, with the model's name and who
asked:

- When a rewrite would settle the comment and the pinned words are still in
  the script, the reply carries a **Try** block. **Use this** writes it over
  the pinned words and resolves the thread; undo puts the words back
- **Ask again** after another reply and the coach sees the whole thread
- **Ask about all** in the Comments head asks about every open thread the
  coach has not answered last, one after another
- Only editors can ask. The coach's reply cannot be edited, only deleted. A
  resolved thread is reopened before asking
- The script and the thread, other people's comments included, are sent to
  the asker's own AI provider

Folded under the script, the storyboard is a filmstrip: one row of small
pictures, a group for each section with its name, colour and time. Press a
picture to move the script to that shot; the shot you are on is outlined. Pull
the grip up for the full cards. The filmstrip redraws as you type. It replaced
the timeline band and its zoom buttons. A phone has no room for the row and
folds the storyboard to its bar, upright or on its side. On a touch screen
the "..." menus on shot cards and sections are full size buttons.

For a long script, press **Outline** at the left of the status line (or
Alt+O) to open a list of the sections and their shots beside the script. Press
a row to jump there; the row you are on is marked and follows as you move.
Fold a section from its arrow, and drag a section's row to move the whole
section. With the keyboard, the arrow keys walk the list, Right and Left
unfold and fold. The outline stays closed until you ask for it, remembers your
choice on this device, and is left out on windows narrower than 1100 px.

You can sketch a video in the outline before writing a word of it. Rest the
pointer on a section and press its **+** to add a shot, or press **Add
section** under the list. Double-click a row, or press F2 on it, to rename it.
While you type a name, Enter saves it and starts the next row: a shot after a
shot, and the first shot of a section after the section's name. On a new row,
Shift+Tab makes a shot into a section that starts there (the shots after it
move into it) and Tab makes a new section a shot again; Esc, or Backspace on
an empty name, stops without adding anything. Every row is written into the
script as you go (``### Name`` for a section, ``! TALKING HEAD`` or
``! WIDE SHOT`` with ``## Name`` for a shot), so the script stays the one place
the video is kept.

Drag any row to move it: a section moves with all its shots, and a shot can go
to any place in any section. The move is made in the script's text, as one
change that Undo takes back. A shot takes its ``## name``, ``!`` line, words and
notes with it. A plain ``//`` comment written right on top of a heading, with no
blank line between, goes with that heading; any other comment stays with the
card it sits under. A ``---`` line stays where it was.

To change a shot's type, rest the pointer on the shot for half a second: on
its ``!`` line in the script, its row in the outline, its picture in the
filmstrip or its card in the storyboard. A list of shot types opens beside it
with the current one ticked; pick one and the shot's ``!`` line is rewritten
(``! SHOT`` becomes ``! B-ROLL``), as one change that Undo takes back. A
pointer passing over shows nothing. Selecting the text of a ``!`` line opens
the list too, and so does tabbing to a shot in the outline or filmstrip: Tab
again goes into the list, the arrow keys move and Escape closes it. A YouTube
project lists its setups first, a film project its framings. People who can
only view a project don't get the list.

A thin timeline runs under the script: one coloured line for each section, as
long as its share of the video, with a red tick where you are. Point at it and
it grows to show each section's name and time and the total length; move away
and it shrinks again. Press a section to jump to it. On a phone or tablet, tap
the line to open it, tap a section to jump, or tap anywhere else to close it.
With the keyboard, Tab to it and use the arrow keys.

Script Rendering
~~~~~~~~~~~~~~~~

Scripts render to a screenplay PDF inside the app, so the Script tab works
without an internet connection:

- Standard screenplay layout: Courier, 1.5" left margin, dialogue indented
  under the character cue, transitions on the right
- A title page from the front matter (``// Title:``, ``// Host:`` ...) and
  page numbers from the second page
- Long speeches break across pages with ``(MORE)`` and ``(CONT'D)``
- ``## Shot title`` lines and ``//`` comments stay out of the PDF
- Text in the PDF stays searchable
- Inline PDF preview and download

To use the hosted md2script converter instead, set ``MD2SCRIPT_URL`` (see
:doc:`deployment`).

The PDF tab has two layouts, chosen at the top of the tab:

- **Screenplay** is the layout above.
- **Two-column** puts what is seen beside what is said, the way YouTube and
  commercial scripts are often read. Each shot is a row: the shot kind, its
  title, the action and any ``// B-roll:`` and ``// On screen:`` cues on the
  left, the spoken lines on the right, and down the side the shot number,
  when it starts and how long it runs at your reading speed. A script with no
  ``@NAME`` cues is read as the presenter's words, so its text goes on the
  right.

A project in the YouTube writing style opens in Two-column and a screenplay in
Screenplay. A layout you choose is remembered for that project on this device,
and Download saves the layout on show. Two-column is always made inside the
app, also when ``MD2SCRIPT_URL`` is set.

Agents and API Tokens
~~~~~~~~~~~~~~~~~~~~~

An AI agent can work on your storyboards through the built-in MCP server: it
reads and rewrites scripts, edits cards and sets thumbnails, and your open
editor updates live. It signs in with a personal API token from your profile
page. See :doc:`mcp`.

Published videos
~~~~~~~~~~~~~~~~

Once a video is out, link it to its project from **Publish** on the project's
stage bar (**Learn** opens the same list with the main video's numbers). Paste a YouTube link (watch, ``youtu.be``,
``/shorts/`` or ``/live/``) or the 11-character video id. FilmColab looks up
the title and thumbnail without signing in to Google (and the publish date and
length when the server has a YouTube API key); if the lookup fails, choose
**Edit** to type them. A project can hold several videos, such as the main
video and its shorts; the first one linked is the main video, and **Make main**
changes it. The main video's thumbnail sits beside the project name on the top
bar and on the project's tile, linking to YouTube. Viewers see the videos;
editors and owners link, edit and unlink them. Unlinking changes nothing on
YouTube.

**Stats** under a video shows its views by day since publishing as a line
(hover for a day's number) and a table of its numbers 24 hours, 7 days and
28 days after publishing, so videos can be compared at the same age. When the
server has a YouTube API key, views, likes and comments are fetched once a
day, and editors can **Fetch today's numbers** straight away. Impressions and
click-through rate are only in YouTube Studio: type a day's numbers, or
**Import Studio CSV** (in Studio's Analytics, Advanced mode, export the video's
Table data as a CSV; an export by date from the day it was published gives
every day). Numbers nobody has are shown as a dash, never as zero.

Titles and thumbnails are often changed after publishing. With a YouTube API
key, the daily fetch notices a new title or thumbnail and logs it; editors
can also log one by hand under Stats (the new title, or a link to the new
thumbnail, and a note). Each change is a numbered dashed line on the views
chart and is listed with views a day in the week before and the week after.

Edit companion
~~~~~~~~~~~~~~

A narrow page to keep beside the edit: the project's script, notes, timeline
and comments, following the shot you are on. Open it from **Edit** on the
project's stage bar, or go to ``/storyboards/<id>/companion``. It is
laid out for a panel 320 to 480 pixels wide, so it fits a narrow browser window
beside Final Cut Pro or an iPad on the desk.

- The header names the current shot (scene.shot number, title, camera
  direction and its place on the timeline). Pick another with the arrows, the
  Up/Down or Left/Right keys, or by typing a time: ``1:05``, ``1:02:05`` or a
  Final Cut timecode such as ``00:01:05:12`` (frames are ignored).
- **Script** shows the current shot's scene with the current shot marked.
  **Notes** shows the shot's camera, length and timing, its cast, props and
  locations, its notes (``// Note:`` lines in its script and the note from
  the shoot list), and any note cards in its scene; then the project notes,
  with a search box. Owners and editors add a note to the current shot from
  the panel: it is saved as a ``// Note:`` line, so the editor shows it too.
  **Timeline** draws every shot as a block sized by its length, coloured by
  scene, with the playhead over it; filmed and edited shots are solid. Click a
  block or a shot in the list below to move there (inside Final Cut Pro the
  extension moves Final Cut's playhead too). Each scene shows its planned
  length; actual lengths will show once an edited timeline can be imported.
  Owners and editors change a shot's status (planned, filmed, needs pickup,
  edited, cut) from the list. In the **Script** tab the shot under the
  playhead has the same statuses as buttons (pressing the lit one puts it
  back to planned) and a note box that saves a comment at the playhead.
  A shot that needs a pickup still counts as to film; a cut shot doesn't.
  Under the shot at the playhead, **Next** shows the next shot, how long
  until it starts, its camera direction and its ``// B-roll:`` and
  ``// On screen:`` cues; click it to jump there.
  **Following your real cut.** Shot times come from the script until you line
  them up with an edit. In Final Cut Pro, open your edited project (any
  project that isn't FilmColab's export) and the Script tab follows its
  playhead. As the playhead reaches a shot, tap **Starts here** on it (or on
  the Next box); the shot is pinned there for that Final Cut project, and the
  shots after it follow at their planned lengths until the next one you pin.
  **Unpin** puts a shot back. Each Final Cut project keeps its own times.
- **Markers from the script.** In the Final Cut panel, drag the bookmark next
  to the project's name to the start of your edit: each scene becomes a
  chapter marker and each ``// B-roll:`` or ``// On screen:`` cue a to-do on
  its shot, so the timeline index is the edit's checklist. With a real cut
  open they follow its Starts here times
  (``GET /api/export/storyboards/{id}/fcpxml/script-markers[?sequence=…]``).
- **Captions from the script.** Drag the captions bubble in the Final Cut
  panel to the start of your edit: each shot's spoken lines (not directions,
  speakers, parentheticals or cues) become captions shared over the shot, in
  two-line chunks, timed to your real cut when one is open. The same captions
  download as SRT from
  ``GET /api/export/storyboards/{id}/fcpxml/captions?format=srt``.
- **Find the best take.** The Final Cut panel's Takes tab transcribes the
  clips you drop in, on your Mac (nothing is uploaded), and lists where each
  line of the shot at the playhead was said, best take first. Drag a take onto
  the timeline; a line in no take can mark the shot Needs pickup.
  **Comments** lists comments made at the playhead in time order, then
  those quoting the current shot's script, then the rest. Owners and editors
  type a comment and it is saved at the playhead: the shot, the time into
  it and the time in the sequence. Click a comment's time to move there.
  Anyone can reply or resolve. **Markers for Final Cut** turns the open
  comments made at the playhead into an FCPXML file of to-do markers.
  Each marker sits at its shot's place in the exported project plus its
  time into the shot, so the markers line up with a project dragged in from
  FilmColab even when it has scene cards. Inside Final Cut Pro the button
  reads **Drag N notes to Final Cut** and the panel shows a tile: drag it to
  the start of the edit (or connect it above) and the notes become to-do
  markers in the timeline index.
  Inside Final Cut Pro, an ``// On screen:`` line in the **Script** tab has a
  grip: click it (or select any text in the script) and the panel shows a
  tile that drags that text onto the timeline as a Basic Title lasting the
  shot. On the
  project page these comments show their time and shot instead of a passage.
- It updates live as the project changes, comments included. Apart from
  notes, shot status and comments it edits nothing, so it suits viewers too.

A ``// Note: ...`` line under a shot in the script is a production note: it
stays with the shot (other ``//`` comments are dropped from the shot), does
not count towards the shot's length, and appears in the shoot list and in the
Final Cut Pro export, where each clip's note in the inspector lists the shot's
notes, the shoot note, cast, props and locations.

The Final Cut Pro workflow extension (issue #149) hosts the same page. The page
offers ``window.FilmColabCompanion`` with ``setPlayhead(seconds)`` (follow
Final Cut's playhead), ``onSeek(callback)`` (called with seconds when the user
picks a shot or time; a ``WKWebView`` host also gets
``{type: "seek", seconds}`` through ``webkit.messageHandlers.filmcolab``),
``setSequence(name)`` and ``useToken(token)`` (sign in with a personal API
token, kept in memory only; ``#token=...`` in the address works too and is
removed once read). In a ``WKWebView`` with no token yet, the page posts
``{type: "ready"}`` and waits. The live WebSocket accepts API tokens for this.

Export
------

Final Cut Pro XML
~~~~~~~~~~~~~~~~~

Export storyboards to FCPXML 1.11 format:

- 1920x1080 @ 25fps format
- Grey placeholder generators as base clips
- Native FCP caption track (ITT format) with dialogue/action text
- Header overlays showing card metadata
- Scene chapter markers for navigation
- Automatic 2-line caption splitting for FCP compliance
- Downloads as ZIP containing ``.fcpxml`` and ``Media/`` folder
- Scenes and shots in story order: each scene, then its shots
- Note cards stay off the timeline; their text goes in their scene's clip note
- No library location in the file, so Final Cut imports it into the library you
  choose on any Mac

JSON Export
~~~~~~~~~~~

Full storyboard backup in JSON format including all metadata and cards, and
the script exactly as written under ``script``.

Script (.md)
~~~~~~~~~~~~

Export, Script (.md) downloads the script as it is on screen, comments and
any typing that hasn't saved yet included. The PDF in the Script tab, the
JSON export and the MCP tools read the same saved script; Final Cut Pro,
the teleprompter, the edit companion and the lists read the scene and shot
cards, which are kept in step with it.

Production Lists
----------------

Automatic generation of production documents from card metadata:

- **Shot List**: All shots with duration, cast, locations, and props
- **Call Sheet**: Characters with actors, contact info, and scenes
- **Props List**: All props with quantities and scene appearances
- **Locations List**: Filming locations with scenes and shooting time

Available in JSON, HTML, and CSV formats.

Comments
--------

Storyboard-level discussion system:

- Chronological comment threads
- Edit and delete own comments
- Relative timestamps
- Real-time updates across connected users

Stanley, the coach
------------------

**AI coach**, next to Outline and Story under the script, opens Stanley,
FilmColab's AI coach. The button carries a sparkle, the mark for anything an
AI does. It opens a panel that reviews the script and says how to make the video better (epic #636). It uses
an AI account of your own; FilmColab never pays for or shares a key.

- **Review my script** sends the script, the project's creative direction and
  your channel profile to your model, once, when you press it. Before you
  press, the panel names the model and the likely cost.
- The review comes back as a verdict (Ready or Revise, with a score out of
  100), bars for Hook, Structure, Clarity, Payoff and Ending, and notes. Each
  note is pinned to the line it quotes, which is underlined in the script, and
  is listed on the Checks tab too (issue #457).
- A note says what a viewer will feel and what to do. Where a rewrite helps
  it has a **Try** block: **Use this** writes it over the line, as typed, so
  undo works. **Rewrite it myself** selects the line. **Dismiss** closes the
  note.
- Stanley also looks at Promise and Pacing, and at your own rules: each
  line of **My rules** in your channel profile is a rule ("Always show the
  finished build first"). A note that comes from one of them says **Your
  rule:** and the rule (issue #627).
- **What Stanley looks for**, in the panel, lists the rubric in plain words
  and your rules, with a link to edit them. The rubric item on a note (Hook,
  Clarity …) opens that list at its item. On someone else's project it shows
  the owner's rules, which are the ones that project is reviewed against.
- Every review, comment answer and chat carries the rubric, your rules, your
  channel profile and the project's creative direction. Locked fields are
  given with their values as fixed. Once you have published videos, your
  channel learnings go too, as evidence a note may cite.
- A review is advice. Unlike an agent's impact score, a Revise from Stanley
  does not hold the Publish steps.
- After the script changes the panel says so and offers **Review again**,
  which replaces the earlier notes: one whose line has gone is marked fixed.
- People who can only view a project can read a review but not ask for one.
  Everyone spends their own key: an editor on your project cannot spend
  yours.

Talking to Stanley
~~~~~~~~~~~~~~~~~~

The box at the foot of the AI coach panel is a chat with Stanley (part of
issue #629). Ask anything about the script ("Is the intro too long?") or ask
for lines ("Write me a cold open").

- Stanley sees the same things as a review (the script, the creative
  direction and your channel profile), plus the section the caret is in and
  any words you have selected. Selected words show above your message.
- Enter sends; Shift+Enter starts a new line.
- When you ask for lines, the answer carries them in the script's own format
  with **Add to the script** and **Copy**. **Add to the script** puts them
  after the line the caret is on, set off by blank lines, as typed, so undo
  takes them out.
- While a chat is open, **Back to the review** shows the review and **Back to
  your chat** returns.
- The **⋯** button above Send picks the model Stanley uses (the same choice
  as on your profile, so reviews use it too), clears the chat to start again,
  and opens the AI coach settings.
- The chat is kept in this browser tab only, not on the server; each message
  sends the chat so far. Every message is one call on your own AI account and
  counts towards your monthly limit.
- Only people who can edit a project, with an AI connected, see the box.

The script's right-click menu
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Right-click the script for the things that fit the words under the pointer:

- On a misspelt word: its closest spellings (pick one to put it in), **Add
  "word" to your dictionary** and **Ignore "word"**. See *Spelling* below.
- On a line with a note: **See the AI coach's note** opens the panel on that
  note's card, **Use the AI coach's rewrite** writes its Try block over the
  line, and **Dismiss this note** closes it. A note from another check opens
  on the Checks tab.
- **See the comment** on commented words, and **Comment on this line** (or on
  the selection), which opens the Comments tab pinned there.
- **Tag … as** on a word, **Change the shot type** on a ``!`` line, **Add a
  story beat here** inside a section and **Remove this beat** on a beat line.
- **Cut**, **Copy** and **Paste**.

The Menu key or Shift+F10 opens it at the caret; arrow keys, Enter and Escape
work in it. Shift with the right-click, or a touch, gives the browser's own
menu. People who can only view a project get the items that change nothing.

Spelling
~~~~~~~~

The script is spell checked as you write, with the same checker as Markdown
Studio: Hunspell word lists (British English, or American English when the
browser's language is ``en-US``) run through nspell in a worker, so typing
never waits and it works offline once the lists have loaded.

- A word the list doesn't know gets a red wavy line; a word is left alone
  while you are still typing it.
- Acronyms (GPIO), words with digits (SG90), mixed-case names (iPhone),
  ``@`` cues, ``code``, web addresses and file names are not checked.
  Makers' and video words (MicroPython, neopixel, voiceover, outro) are
  known, and so are the words of your characters' names.
- Right-click a marked word for its closest spellings, **Add to your
  dictionary** (kept on this device, for every project) or **Ignore** (until
  you reload).
- A section heading or shot line drawn as a label away from the caret shows
  no wavy line; put the caret on it, or use the new script editor, to see it.
- **Check spelling** in the project menu turns it off and on, on this device.
  People who can only view a project see no wavy lines.

The files: ``spelling_core.js`` (the rules, shared with the worker),
``spelling_worker.js``, ``script_spelling.js`` (marks, dictionary, the menu's
actions), and ``app/static/vendor/nspell.js`` with
``app/static/vendor/dictionaries/``.

Connecting an AI
~~~~~~~~~~~~~~~~

**Profile > AI coach** holds your connection (issues #158, #160, #624, #625):

- **Connect OpenRouter** sends you to OpenRouter to approve FilmColab and set
  a spending limit there; you come back connected, with no key to copy.
- Or paste a key from Anthropic, OpenAI or Google Gemini. FilmColab checks it
  with the provider before keeping it.
- Adding or replacing a key asks for your FilmColab password again.
- A key is encrypted on the server and never shown again: the page shows its
  last four characters, when it was added and when it was last used. It
  works on every device you sign in on. **Remove** forgets it at once.
- **Full reviews use** and **Quick questions use** choose the models,
  **Tone** is Gentle or Direct, and **Stop at, each month** is a limit in
  dollars: at the limit Stanley stops until you raise it or the month ends.
- **This month** shows what Stanley has spent. Costs are estimates from
  list prices; your provider's bill is the real figure.
- An API token cannot read or change any of this, so a token handed to an
  agent cannot reach your keys.

Not built yet: asking Stanley questions (#629), another fix for a note
(#628), tips at other stages (#630), reviewing a cut (#631), learning from
published videos (#632), a per-project switch that keeps a script away from AI
(#633) and a custom endpoint for self-hosted models (#634).

Who's here
----------

When anyone else has the project open, including you on another device,
circles in the top bar show who is here (issue #586):

- One circle per device, in that person's colour, with their initials. A
  dashed circle can only view; a phone has a small phone mark.
- Press the circles for the list: "You, on this Mac", "You, on an iPhone",
  and everyone else by name, with what they are doing ("Editing the script",
  "Viewing the storyboard").
- Alone, or offline, nothing shows.
- In the script, each other person who can edit has a caret in their colour
  with a small name flag ("Sam", or "Kevin · iPhone" for your own other
  device) and a tint over what they have selected. The flag fades after two
  seconds still. The outline shows a dot where they are, and **Go to** in the
  menu brings their place into view (issue #587).
- Typing is live: each change goes to everyone else as it is made, not when
  you pause, and changes made at the same moment are both kept, one after
  the other (issue #589).
- The server saves the script a second after the last change, once for
  everyone. A device that loses its connection keeps typing; when it is back
  it gets what it missed and sends what you typed. Changes made outside the
  editor, such as renaming a card on the storyboard, show up in every open
  editor without losing anyone's typing (issue #590).

Teleprompter
-------------

Full-featured teleprompter mode for reading dialogue during filming:

- White text on a black background, in a serif or a sans typeface (the **...**
  menu), with one control bar that fades a few seconds into play
- Mirror mode for teleprompter hardware, set per device: a phone paired by QR
  code opens mirrored while the laptop stays unmirrored. **Mirror** flips the
  current device and **Mirror phones** flips the paired phones
- Speed in words a minute (60 to 300), starting at your own reading speed
  from your profile, and font size (24-120px). A bigger or smaller text keeps
  the words a minute. The bar shows the time read and the time left at that
  speed, on the paired phone's controls too
- For one presenter: when only one person has ``@`` lines (or none do), the
  speaker's name is left out before each paragraph, headings are small, the
  section being read sits small in the bottom corner, and directions (action
  lines and asides such as ``(smiles)``) show as small dimmed cues. **Speaker
  names** and **Directions** in the **...** menu switch either for every
  device in the room, and are remembered for you in that browser
- Keys are named in each button's tooltip and listed under **?**
- Shot selection and navigation
- Remote control sync via WebSocket for multi-device control
- Identical line wrapping on every device: the script is laid out in a
  900px virtual column and shrunk to fit narrower screens such as a phone
- Rewind or advance with the scroll wheel, trackpad, touch drag, Page Up/Down
  or Shift+arrows; every connected device follows to the same line
- Devices that open the teleprompter mid-take catch up with the current shot,
  font size, speed and position
- Display mode (``?mode=display``) for the phone on the mirror rig: only the
  script, with the screen kept awake while playing
- Pair a phone by scanning a QR code: it opens display mode without logging
  in, using a single-use code that expires after 10 minutes. The server draws
  the QR code, so no CDN is needed, and the dialog shows the link the phone
  will open (built on ``APP_BASE_URL``) and any server error word for word
- The storyboard page follows the teleprompter: an outlined picture in the
  filmstrip and a highlighted row in the markdown editor mark the line on the
  teleprompter's reading guide
- The playhead (the outlined picture in the filmstrip, a highlighted row in
  the markdown editor and the current shot in the storyboard) works with or without the
  teleprompter open
- Click a line in the markdown editor, a shot card, or a picture in the
  filmstrip (the script scrolls to that shot's own line), to move
  the playhead and any open teleprompter to that line, which lands on the
  reading guide of every teleprompter
- A teleprompter opened after a line was picked shows the same shot and line
  as the devices already open; if none was open, it starts at that line
- The storyboard is a pull-up sheet under the script, on a computer, a tablet
  and a phone. Drag its bar with the mouse or a finger, or press the grip, to
  rest it folded to the filmstrip, at half or nearly full; it stays wherever it is let go
  and is drawn onto a stop when one is close. The current shot is outlined and
  scrolled into view inside the sheet. Shot cards
  sit two to a row on a phone, and tapping the script folds the sheet to make
  room for the keyboard
- On a touch screen, swiping over shot cards scrolls the storyboard; press and
  hold a card for a moment to pick it up and move it
- Script edits show on every open teleprompter as they are saved, keeping the
  reader's place
- Keyboard shortcuts for hands-free operation
- Fullscreen support with auto-hiding controls
- Per-storyboard preference persistence

Characters and Cast
-------------------

- Create and manage characters with descriptions and notes
- Assign actors to characters per storyboard
- Assign characters to specific cards for shot list generation
- Character references (``@NAME``) in scripts link to profiles

Metadata Management
-------------------

Locations
~~~~~~~~~

- Create and manage filming locations with addresses
- Assign locations to cards
- Automatic location list generation

Props
~~~~~

- Create and manage props with descriptions
- Assign props to cards with quantities
- Automatic props list generation

Email Verification
------------------

- Automatic verification email on registration
- Secure random tokens with 30-day expiration
- Resend verification capability
- HTML email templates

Account Tiers
--------------

Three subscription levels managed through Stripe:

- **Free**: Single storyboard, up to 100 cards
- **Premium**: Multiple storyboards, up to 1000 cards
- **Pro**: Unlimited storyboards and cards, advanced features

Every plan can export, Final Cut Pro included, so a new account can try the
whole script-to-edit path before paying. The Billing page says the same, and
``tests/test_plan_exports.py`` checks the two agree (issue #335).

The Edit stage
--------------

**Edit** in the stage bar opens the Edit page (issue #432), which holds the
whole edit in one place. **Send to Final Cut Pro** downloads the shots as a
Final Cut Pro timeline and says when it was last sent; **Open the companion**
opens the script, notes and comments in a narrow window beside Final Cut.
Under it are the project's cuts. A line at the top names the one thing to do
next: send the shots to Final Cut Pro, upload a cut once you have, or open
the notes on the newest cut that still has some.

**Left to do** (issue #436) lists everything left in the edit: open notes on
your cuts, with the cut, the time and who wrote it, and shots marked as
needing a pickup. Each row links to its place. Owners and editors can tick a
row here: a note is marked done, a pickup shot is marked filmed. Notes done on
a cut's page leave the list when you come back to it. The count shows beside
**Edit** in the stage bar, as "3 left". Ticks in the B-roll and graphics lists
stay in your browser, so those lists aren't part of it. The old ``/cuts`` address
opens the Edit page, and a cut's page leads back to it.

**Footage** (issue #615) appears once the Final Cut panel's Footage tab has
sorted your clips. It shows how many clips and how much was filmed, how long
the keepers run, and for each scene how many of its shots are covered, partly
covered or not found, naming the ones not found. Only numbers are sent from
the Mac: no video and none of what is said. While there is no cut yet, the
line at the top names a shot with no footage, and **Left to do** lists each
one until the panel finds footage for it or the shot is cut from the edit.

Review Cuts
-----------

Upload an edit to a project to watch it or send to a client for review
(epic #252). On the Edit page choose **Upload a cut**: MP4 and MOV files
work, ProRes included, up to 20 GB. The file goes up in 50 MB parts; if the
connection drops, pick the same file again and the upload carries on where it
stopped.

FilmColab then makes a copy that plays in any browser (H.264 at the original
frame rate, at most 1080p), a poster frame and a filmstrip for the scrub bar,
and reads the frame rate, length and start timecode. The cut shows its
progress while this runs. Owners and editors upload, rename and delete cuts;
viewers can watch them.

To send a cut to a client, choose **Share for review** from the cut's menu.
Each link can say who it is for, work for 7, 30 or 90 days or until you turn
it off, and have a password. Copy it, or email it when the server can send
mail. The dialog shows who has opened each link. A client opens the link,
gives their name and email once (and the password, if there is one), and is
remembered on that browser. They see only that cut, nothing else in the
project. **Turn off** stops a link at once; anyone who opens it afterwards is
told it was turned off.

Click a ready cut to watch it in the review player; clients get the same
player. It shows timecode from the file's own start timecode (drop-frame for
29.97 and 59.94 when the file uses it) and has these keys:

- **Space** plays and pauses; **K** pauses.
- **L** plays forward, faster with each press (1×, 2×, 4×, 8×); **J** plays
  backwards the same way.
- **Left** and **Right** arrows (or **,** and **.**) step one frame; with
  **Shift** they jump one second. **Home** and **End** go to the start and end.
- **F** is full screen and **M** mutes.

Point at the scrub bar to see a frame from that moment. Speed goes from 0.5×
to 2×. On phones and tablets the buttons are larger and you drag the scrub
bar to move through the cut.

**Notes.** Pause on a frame and press **C** (or click the note box) to leave
a note there. To note a stretch, such as "remove this section", press **I**
at its start and **O** at its end first; with only one of them set, the note
runs from that point to where you are. Choose a type so the editor sees at a
glance what is asked: Blur, Cut, Audio, Colour, Text or General. **Ctrl+Enter**
(**Cmd+Enter** on a Mac) adds the note. Notes are listed beside the player in
the order they come in the cut and marked on the scrub bar in their type's
colour; click one to go to it. Clients see everyone's notes by name, and the
project's members also see each reviewer's email. Anyone can delete their
own notes; owners and editors can delete any.

**Notes to self.** On a cut's page, tick **Only me** before adding a note to
keep it to yourself (issue #433): no one else on the project and no client on
a review link ever sees it, its replies or its marker. It shows a lock and
"Only me" in your list, and counts among your open notes on the Edit page.
Watching your own cut works the same way as reviewing: Space, J, K and L to
play and shuttle, C to add a note at the playhead.

**Mark chapters as you watch.** Owners and editors press **Mark chapters**
above the Scenes list (issue #435). The cut plays from the start and the bar
names the next scene; press **S** where it starts and the bar moves on to the
next one, so every scene can be placed in one play-through. **Backspace**
undoes the last one, back to where it was or to the storyboard's estimate,
and **Esc** or **Done** stops. Scenes you don't mark keep their estimate and
still say Estimated.

**The final cut.** When a cut is the finished video, choose **Mark as
final** from its menu on the Edit page (issue #438). A project has one final
cut, so marking another moves the **Final** badge; **Not the final cut**
takes it off. The Edit page then shows **Final cut against the plan**: the
real length beside your target length and the storyboard's plan, and a table
of each section's planned and real time. Real times come from the cut's
scene chapters; a scene you have not marked shows "About" until you mark it.
If you spoke faster or slower than the words a minute the script timings use,
a button offers to take the measured speed. The same summary shows in the
project's published videos (the stage bar's Learn), and the performance
dashboard uses the final cut's length when YouTube has not given one.

**YouTube chapters.** Under the final cut's figures, **YouTube chapters**
lists each scene at the time it starts in the final cut (issue #439), ready
for **Copy chapters** and pasting into the video description. Owners and
editors can give a chapter its own name or untick it to leave it out; the
script keeps its scene names. The first chapter always starts at 0:00, so
leaving out the opening scene folds it into the next chapter. FilmColab
checks YouTube's rules (at least three chapters, each at least ten seconds)
and says what to fix, and a scene whose start you have not marked on the cut
says Estimated so a guessed time isn't published by mistake. The same list
shows in the project's published videos. The publish pack shows the same
chapters under **Chapters**, says whether the YouTube description has them
yet, and copies them in one click.

**Use this frame.** Under the player on a cut's page, **Use this frame**
pauses and offers what to do with the picture at the playhead (issue #443).
**Put on** names the shot the frame falls in and makes it that shot's own
picture, so a real frame is on the card in two clicks. If the shot already
has its own picture, it says **Replace the picture** and asks first.
**Download this frame** saves it at full size, cut from the file you
uploaded rather than the web copy, as a starting point for the YouTube
thumbnail. **Fill shot pictures from this cut** lists the shots that have no
picture and sit in a scene you have marked on the cut, then gives each one
the frame from the middle of its part of the scene. Shots share their scene's
time in proportion to their planned lengths. Viewers can download frames
only.

**Transcript.** The **Transcript** tab beside Notes and Script holds every
word said in the cut, with its time (issue #440). Owners and editors press
**Transcribe this cut**; it runs on the server in the background and the tab
shows how far it has got. As the cut plays, the word being said is
highlighted. Click any word to play from there, and search to find every
place a phrase is said (Enter steps through them). **SRT** and **VTT**
download captions with the real timings. Clients on a review link never see
the transcript.

**Script and what was said.** Once a cut has a transcript, **Compare with the
script** in the Transcript tab lines the script's spoken lines up with what
was said (issue #441). It is plain text matching, with no AI. Each line is
marked said as written, said differently (with what was said), dropped or
moved, and lines added on the day are listed after the line they follow.
Click a time to play from there. Owners and editors get two suggestions,
and nothing changes until they say so: **Place chosen chapters** starts each
ticked scene where it was first said, and **Update the script** makes the
ticked changes as one new version of the script, keeping the old one in its
history. If the script changed since the comparison was made, both are
refused; compare again.

**Shorts on the cut.** The **Shorts** tab on a cut's page lists the moments
cut out as Shorts (issue #442). Owners and editors press **Add a Short at the
playhead** for a 30 second range, then set its ends with **Start here** and
**End here** or drag them on the band above the scrub bar. Each Short shows
its in and out timecodes on the cut's own clock, its length (with a warning
over 60 seconds) and what is said in it when the cut has a transcript.
**Copy** gives the list as text and **CSV** downloads it. **Download markers
for Final Cut Pro** includes each Short as a marker across its range.

**The script beside the cut.** On a cut's page, **Script** beside **Notes**
shows the project's scenes with each shot's storyboard picture and its lines
(issue #434). As the cut plays, the scene under the playhead is highlighted
and scrolled into view, using the cut's scene chapters. Press a scene's name
to play the cut from that scene. Pressing C to add a note brings the notes
back. Clients on a review link never see the script.

**Replies and done notes.** Anyone who can see a note can reply to it:
press **Reply** under the note. Owners and editors press **Done** when a note
is dealt with, or **Won't do** with a reply to say why, and **Reopen** to open
it again. Clients see each note's status. The list shows open notes; choose
Done, Won't do or All above it to see the others. Notes, replies and status
changes appear straight away for everyone looking at the cut, editor and
clients alike.

**Notes on the picture.** Pause and click the picture where something
needs changing. A bubble opens on that spot with the note types; pick one,
type the note and press **Enter**. While the video plays, a click pauses it
first. The note shows as a pin and bubble on the picture whenever the player
stops on its frames; click the pin to hide or show its bubble. A note on one
frame is a marker above the scrub bar; a range is a bar along it. In full
screen the picture fits both ways, so a portrait clip shows its whole height.

**Markers like Final Cut.** Every note is a marker on the scrub bar, coloured
the way Final Cut colours its markers: red for an open note (a to-do), green
for a done one (a completed to-do) and blue for won't do. A range note
carries a bar across its frames. Scenes start with an orange chapter marker.
Point at a marker and a bubble above the scrub bar shows the note: its type
and status, its time, the text, who wrote it and how many replies it has. On
a touch screen, tap a marker to see the bubble and tap it again to go to the
note; tap anywhere else to put the bubble away. Clicking a marker goes to its
note; if the note is filtered out of the list, the list switches to All.

**Markers in Final Cut.** On a cut's own page, **Download markers for Final
Cut Pro** saves an `.fcpxml` file. In Final Cut choose **File > Import > XML**:
it makes a project holding the cut with each note as a marker (open notes as
to-dos, done notes as completed to-dos, won't do notes as plain markers, with
replies in the marker's note) and each scene as a chapter marker. Final Cut
asks you to relink the clip to your copy of the media the first time. Markers
don't yet sync back into a project you're already editing; that needs the
Final Cut workflow extension (#149).

**Passcodes.** When you make a review link, type a passcode or press
**Make one** for a six-digit code. Clients enter it once, along with their name
and email. Send it separately from the link.

**Scene chapters.** On a cut's own page, the project's scenes show as
chapters: a coloured band under the scrub bar, one segment a scene, and a
**Scenes** list beside the player. Point at the scrub bar to see which scene
you're in, click a scene in the list to go to its start, and press **[** or
**]** to go to the previous or next scene. Each note also says which scene it
falls in. Until someone places them, scenes are spread over the cut by the
lengths planned on the storyboard and marked *Estimated*. Owners and editors
go to where a scene really starts and press **Start here**; **Reset** puts it
back to the estimate. Clients on a review link don't see scene names.

Placeholder Images
------------------

Every shot card has a picture of what the shot will look like, before any
footage exists. The page draws it in layers: a setting (a studio, a room, a
workbench, a cutting mat, outdoors or a screen), then the subject (a
presenter, people or hands), props, what is on a screen, on-screen text and a
badge. The picture takes its section's colour, follows the light and dark
themes and stays sharp at any size. A talking head, a screen recording,
B-roll and a top-down shot each look different, and so does each film
framing.

The picture is composed from the shot's own lines, so cards differ without
anyone designing them:

- The ``!`` line sets the setting and the subject: a presenter for a talking
  head, a screen for a screen recording, the thing itself for B-roll, a mat
  and hands for a top-down shot.
- ``// B-roll:`` and ``// Part:`` lines choose what is drawn: a Pico, a
  Raspberry Pi, a breadboard, a circuit board, a servo, a motor, wires, a
  soldering iron, a multimeter, a laptop, a phone, a 3D printer, a
  controller, a notebook or a robot. With no cue, the shot's title and then
  its words are read for the same names. Up to two things are drawn.
- A plain ``! SHOT`` that names one of those things shows the thing, not a
  person.
- ``// On screen:`` text is drawn as a lower third. In the filmstrip, where
  there is no other place for it, a shot's ``##`` title is drawn there too.
- A screen recording shows its first line on the screen.
- Two shots of a kind in a row are varied (which side the presenter sits,
  the room, how close), and a shot always looks the same from one visit to the
  next.

To change a shot's picture, hover over the preview in the Edit shot dialog
and click **Edit** (or use **Edit thumbnail** in a shot card's menu). A panel
opens beside the fields with a live preview and the picture's layers, front
to back: the on-screen text, each prop, the subject, the setting and the
badge. Layers the picture does not use yet (a badge, text) are listed too,
switched off.

- The **eye** on a row shows or hides its layer.
- Clicking a row opens it. **Swap for** changes the drawing from a picker of
  every drawing for that layer.
- A subject has **Framing** (wide, medium, close, very close), **Side** and
  **People** (1 to 4). A prop has **Size** and **Side**, and **Remove this
  prop**. Text, a label and a screen's first line are typed.
- **Add a prop** adds another, up to three.

Until you change something the picture is automatic and follows the shot as
you edit it. After a change it stays as you set it, the preview is marked
**Custom**, and **Reset to automatic** goes back to the script's choice. On
a shot card, text that is the shot's title is left out of the picture, since
the title is under it; it shows in the filmstrip and follows a rename.

The Final Cut Pro export carries a grey still for each card, drawn on the
server from the nearest of its older settings (framing, people, background,
camera move, label). Thumbnails made before the layer list keep working and
open as layers. Esc closes the panel before the dialog.

Install FilmColab as an app
---------------------------

FilmColab is a Progressive Web App, so it can be installed and opens in its
own window on the project list, with the clapper F as its icon.

- **Chrome or Edge on a Mac or PC:** the install button in the address bar,
  or **Install app** in the account menu (it shows only when the browser
  offers to install).
- **Safari on a Mac:** File > Add to Dock.
- **iPhone and iPad:** Share > Add to Home Screen, in Safari (and, from
  iOS 16.4, in other browsers' share menus).
- **Android:** the browser menu's **Install app**, or **Install app** in the
  account menu.

.. image:: _static/install-app/install-menu.png
   :alt: The account menu with Install app above Log out
   :width: 640

The installed app is the same site: it needs a connection, signs in the same
way and gets every update as soon as it is deployed. The service worker
(``app/static/js/sw.js``, served at ``/sw.js``) keeps only the app shell:

- Versioned static files (``/static/...?v=``) and the pinned Bootstrap files
  from jsDelivr are kept after their first load, so the app opens quickly.
- Pages, ``/api`` requests, uploads, video and websockets always go to the
  network, so live collaboration, saves and logins work as in a browser tab.
- With no connection a page shows **You're offline** (``/offline``), which
  reloads itself when the connection comes back.

.. image:: _static/install-app/offline-phone.png
   :alt: The offline page on a phone in the dark theme
   :width: 240

``pwa.js`` registers the worker as ``/sw.js?v=<app_version>``. The version
changes with every deploy that touches a static file, which installs a new
worker and deletes the old cache. ``/manifest.webmanifest`` is
``app/static/manifest.webmanifest``; its icons are ``icon-192.png``,
``icon-512.png`` and ``icon-maskable-512.png`` (the mark on a full purple
square for Android's shaped icons), drawn from ``logo.svg``.

The phone teleprompter display and the Final Cut Pro panel are unchanged and
still open from their own links.

Slides
------

A project can have one deck of slides, kept beside its script (epic #451).
Open it from **Slides** in the project's tools menu, or from the Slides stage
in the top bar.

.. image:: _static/slides/slides-view.png
   :alt: The Slides view: slide markdown on the left, a preview of each slide on the right
   :width: 640

The deck is written as slide markdown, the format the ``pykeynote`` library
reads and writes, so a deck made in FilmColab opens in Keynote and one exported
from Keynote can be pasted in:

.. code-block:: markdown

   <!-- transition: wipe 0.75s -->
   # Build a robot arm
   ## For under £50

   ---

   <!-- build: body, fade and move, by bullet -->
   # What you need

   - A Raspberry Pi Pico
     - or a Pico W
   - Four servos

   ![The arm](https://example.com/arm.jpg)

   ???
   Hold up each part as you name it.

- A line of ``---`` starts a new slide.
- ``#`` is the slide's title; a ``##`` straight after it is the subtitle.
- ``-`` is a bullet; two spaces before it indent it a level.
- ``![alt](address)`` is a picture; a ``.mp4`` or ``.mov`` is a video.
- Pipe tables become Keynote tables.
- Everything after ``???`` is presenter notes.
- Settings go in HTML comments: ``layout``, ``transition``, ``build`` and
  ``skipped``, as pykeynote's README describes.

The preview beside the markdown is simple, not pixel exact: it shows each
slide's text, pictures, settings and notes, and marks the slide the cursor is
in. Press a slide to put the cursor on it. The deck saves a second after you
stop typing, exactly as typed. **History** keeps the deck as it was before
each stretch of editing (the newest 50), and **Put back** restores one; the
deck it replaces is kept too. Viewers can read the slides but not change them.

Slides from the script
~~~~~~~~~~~~~~~~~~~~~~

**From the script** (or **Make slides from the script** on an empty deck)
makes a first deck with no AI: a title slide from the project's title and the
first line of its description, then a slide for each ``###`` section with
bullets from the section's ``// On screen:`` cues and its list lines
(``- A Pico``, ``1. Print the parts``). B-roll cues and notes are left out.

Each slide made this way starts with a comment that links it to its section,
such as ``<!-- section: what-you-need d0b2775b -->``; Keynote never sees it.
Run it again after adding sections to the script and only the new sections
get slides, each after the slide of the section before it. Slides already in
the deck, and slides you wrote yourself, are never changed or duplicated. The
deck before is kept in History.

When a section changes in the script, its slide shows **Script changed**.
**Review** shows what the script would make now beside your slide:

.. image:: _static/slides/script-changed.png
   :alt: The Script changed dialog: the slide and the script's version, line by line
   :width: 640

**Use the script's version** replaces the slide's title and bullets and keeps
its settings and notes; **Keep my slide** leaves it as it is and stops
marking it. A slide whose section has gone from the script says **Not in the
script now**; delete it or keep it.

**Copy cue** under a slide copies ``// Slide: What you need``, to paste into
the script where that slide comes up.

Slide cues
~~~~~~~~~~

A ``// Slide: What you need`` line in a shot says that slide is up from that
point. Type ``/`` and pick **Slide cue** to add one. Like other ``//`` cues it
is never read out and doesn't change the timing, and because it is a line in
the script it moves with the words around it when you edit.

- **Teleprompter**: a small easel marker with the slide's title shows
  where to change slide. It is never part of the words to read.
- **Shoot list**: each group lists the slides it shows, and each shot shows
  its slide cue with the other cues.
- **Final Cut companion**: under the scene's heading, "Slide up" names the
  slide that is up at the current shot. A cue on the scene counts from its
  first shot, and a slide stays up until the next cue.
- **Graphics list** and the clip's note in Final Cut name the slide as
  "Slide: What you need".

.. image:: _static/slides/slide-cues.png
   :alt: The teleprompter with a slide marker between two lines of the script
   :width: 640

Downloading the slides
~~~~~~~~~~~~~~~~~~~~~~

**Download** on the Slides page makes a Keynote file on the server with
``pykeynote``, so no Mac is needed: widescreen (16:9) or standard (4:3), in
Keynote's Basic White theme. **Slides for Keynote** in the project's tools
menu downloads the widescreen one. **Slide markdown (.md)** downloads the deck
as typed. Titles, subtitles, bullets with their levels, tables, pictures,
notes, transitions and builds written in the slide comments all go into the
file. The first Keynote download ticks the **Make the slides** step.

Pictures come only from the project:

.. image:: _static/slides/shot-picture.png
   :alt: The Shot picture menu listing a shot with its picture
   :width: 640

- **Shot picture** on the Slides page lists the shots that have a picture of
  their own and puts one on the slide at the cursor, as
  ``![Arm close up](shot:12)``. The preview shows it.
- A link to a shot's picture copied from FilmColab works too, and so do
  FilmColab's own files under ``/static/``.

Any other picture (a web address, a file on your computer) is left out, and
the download says which slide it was on, rather than failing the whole deck.

The downloaded file has been opened in Keynote on a Mac (December 2026): the
slides, transitions and builds all play as written.

Slide styles
~~~~~~~~~~~~

A slide style gives every slide the same transition and builds when the deck
is downloaded for Keynote, so they are set once instead of on every slide.
Pick the project's style with **Style** at the top of the Slides page; the
button beside it opens **Slide styles**.

.. image:: _static/slides/style-form.png
   :alt: The style form: a transition, then title, subtitle, body and picture builds
   :width: 640

- A style has a transition (effect, duration, direction) and builds for the
  title, the subtitle, the body (all at once or by bullet) and pictures, each
  with Keynote's Build Order settings: start (on click, after previous, with
  previous), delay, duration and direction. Direction is only offered for
  effects that move.
- FilmColab ships **Wipe and fade** (a 0.75s wipe; the title wipes in from the
  left, the subtitle after it, the body fades and moves in bullet by bullet,
  pictures dissolve in after) and **No builds**. **Copy** one to make your own.
- **Make default** sets the style a project uses until it picks one. With no
  default, projects use Wipe and fade.
- A slide that sets its own transition keeps it, and a slide with any
  ``<!-- build: ... -->`` comment keeps its builds and gets none from the style.
- Deleting a style puts the projects that used it back on your default.

The Slides stage sits between Storyboard and Rehearse, and shows only in
projects with a **Make the slides** step. Tutorials and explainers get that
step from the start; any other project gets it when its slides are first
saved. A project without slides shows nothing extra.
