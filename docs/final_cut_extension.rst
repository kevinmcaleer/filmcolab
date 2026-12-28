Final Cut Pro extension
=======================

The FilmColab panel for Final Cut Pro lives in ``fcp-extension/`` (epic #153,
Part 2). It is a small Mac app carrying a Final Cut Pro workflow extension.
In Final Cut, Window > Extensions > FilmColab opens a panel that:

- logs in with a server address and a personal API token (``fc_…``) from the
  profile page, and keeps the token in the macOS keychain
- lists your projects, with a filter
- shows the chosen project's scenes and shots in the **Shots** tab, as a
  plain shot list by default: each shot's code (``3.2`` is scene 3, shot 2,
  as on the Shoot page), its type (the kind its ``!`` line names, such as
  Talking head or Screen recording; a note card reads Note, anything else
  Shot), its title (an untitled shot shows its first words), its cast (who
  speaks in it, from its ``@NAME`` cues) and its length (the ``// Duration:``
  written in the script, else estimated from the words). A wide panel shows
  these as columns; a narrow one puts type and cast under the title. The
  switch above the list goes back to frames: thumbnail, timeline position,
  length, camera direction and script. The hierarchy response gives each
  shot ``shot_kind_label`` and ``speakers`` for this.
- refreshes on demand (Command-R) and each time Final Cut shows the panel,
  reopening the last project

It reads ``/api/auth/me``, ``/api/storyboards``,
``/api/storyboards/{id}/cards/hierarchy`` and
``/api/storyboards/{id}/cards/{card_id}/thumbnail``, all of which accept API
tokens. No server changes were needed.

The extension links ``libProExtension.a`` from Apple's Workflow Extensions
SDK, which you download from Apple while signed in and install into
``/Library/Developer/SDKs``. It isn't committed, because Apple's licence
doesn't allow it. Its ``ProExtensionMain`` entry point answers Final Cut's
connection: without it Final Cut shows "Loading…" and the extension crashes.
Generate the project with ``WITH_PRO_EXTENSION=YES`` to link it. Building, signing and the local test loop are in ``fcp-extension/README.md``.
The Swift API client is in the ``FilmColabKit`` package and is tested with
``swift test`` on a macOS GitHub runner (``.github/workflows/fcp-extension.yml``),
which also builds the app without the SDK.

Dragging and following the playhead:

- Drag a shot, or a scene's header, onto the Final Cut timeline: it goes in
  as a compound clip built by ``GET /api/export/storyboards/{id}/fcpxml/cards/{card_id}``
  (FCPXML 1.11 with a ``ref-clip`` and no library, so Final Cut inserts it at
  the drop point). The film icon drags the whole project
  (``.../fcpxml/project``) onto a library.
- When the project open in Final Cut has the storyboard's name (the full
  export names it so), the panel highlights the shot under the playhead and
  clicking a shot moves the playhead there, using the offsets from
  ``.../fcpxml/timeline``. Retiming clips in Final Cut makes it drift.

Script and teleprompter (epic #337):

- The **Script** tab hosts the edit companion page (``/storyboards/{id}/companion``)
  in a web view. While the panel follows the playhead, Final Cut's playhead
  drives ``FilmColabCompanion.setPlayhead`` and the page's ``seek`` messages move
  Final Cut's playhead, converted between the export's and the companion's
  clocks.
- The **Teleprompter** tab hosts the teleprompter page in controller mode.
  **Pair a phone** asks ``POST /api/storyboards/{id}/teleprompter/pairing`` for a
  code and draws its QR code in the panel; the phone joins the same
  remote-control room.
- Hosted pages sign in with the panel's API token from ``#token=fc_…`` in
  their address: ``app.js`` keeps it in memory only and removes it from the
  address.

Editing with the script (epic #383):

- The page posts ``{type: "markers", name, count, fcpxml}`` when **Drag N notes
  to Final Cut** is clicked. A web view can't start a drag Final Cut accepts,
  so the panel parses it as a ``HostDrop`` and shows a tile over the Script tab
  that drags the FCPXML in (#384). ``markers.fcpxml`` places each note at its
  shot's start in the export plus its offset into the shot.
- Inside Final Cut, ``// On screen:`` cues in the Script tab get a grip, and
  text selected in the Script tab is offered too: the page posts
  ``{type: "title", text, seconds}`` and the panel's tile drags in
  ``GET /api/export/storyboards/{id}/fcpxml/title?text=…&seconds=…`` (with
  ``lower_third=true`` for a smaller title low on the frame), a Basic Title in
  a compound clip. **Break Apart Clip Items** leaves the plain title (#386).

- When the open Final Cut project isn't this storyboard's export, the panel
  calls ``setSequence(name, {realCut: true})`` and sends Final Cut's playhead
  to the Script tab unconverted; the page's seeks move Final Cut's playhead
  unconverted too. Shot starts tapped in the page are stored per project name
  in ``sequence_shot_starts`` (``GET/PUT/DELETE
  /api/storyboards/{id}/sequence-starts[/{card_id}]``) (#390).
- The **Takes** tab (#391) transcribes recorded clips on the Mac with
  Apple's on-device speech recognition (``requiresOnDeviceRecognition``), so
  no media leaves it. Clips dragged from Final Cut's browser arrive as FCPXML
  and the panel reads their ``media-rep`` files; the sandbox only lets it open
  files dragged from Finder or picked in **Choose…**
  (``files.user-selected.read-only``). Transcripts are JSON in the
  extension's Application Support folder. ``TakeMatcher`` in FilmColabKit
  finds each spoken line in them by the longest common run of words (at least
  half the line), best take first, and ``takeFCPXML`` drags a take in as an
  asset clip trimmed to it. The companion posts ``{type: "shot", id}`` so the
  tab follows the shot at the playhead; a line in no take offers **Mark Needs
  pickup** (``PUT /api/storyboards/{id}/cards/{card_id}``).

Sorting footage (epic #618):

- The **Footage** tab files a whole event's clips under the script's scenes.
  Drag an event, clips or a folder onto it (or use **Choose…**, which also
  takes the folder that holds the media, giving the sandboxed panel every
  clip inside). Clips are read once, in the background, by the same reader as
  the Takes tab; a clip is read again only if its file changed (#605).
- Each clip's record (``Transcript`` in FilmColabKit) holds its timed words,
  when it was recorded, the camera that made the file (``cameraName``: the
  file's make and model, else a guess from the file name) and its silences:
  stretches of 1.5 seconds or more with no word and sound under a tenth of the
  clip's loud level (``silences``). A clip with no sound, or sound but no
  speech, is kept with no words.
- ``FootageMatcher`` runs ``TakeMatcher`` over every spoken line of the script
  for each clip (at least 60% of a line's words; lines under three words are
  ignored), so one clip can cover several shots. Where two lines claim the
  same stretch the closer one keeps it. Nothing is guessed: a clip with no
  match has no takes (#606).
- ``sortFootage`` lists a clip under each scene it has takes of, names the
  shots with lines that no clip says, and leaves the rest **Unsorted**. The
  folder button files a clip under a scene or shot by hand; the choice, and
  which clips belong to which project, are JSON per project in the
  extension's Application Support folder (``Footage/<id>.json``). A shot with
  no clip offers **Mark Needs pickup**; clicking a clip opens its shot in the
  Takes tab (#607).
- A clip whose name holds a shot number files itself (#675, epic #674). The
  number is the one the Shoot page gives each shot, scene then shot: ``3.2``,
  ``3-2``, ``S3-2``, ``S03_02``, ``Sc3 Sh2``, ``Scene 3 Shot 2``, or a scene
  alone (``S3``, ``Scene 3``). Camera file names such as ``C0012`` or
  ``IMG_1234`` are never read as one (``shotCode(inClipName:)``). A name only
  places a clip that says no script line; filing by hand wins over both.
- **Ask Stanley** sends what is said in each clip (at most 4,000 characters,
  start and end kept, never the video) in batches of 20 to
  ``POST /api/storyboards/{id}/footage/brief``, which asks the person's own AI
  model on the quick tier (task ``footage_brief``) with the scenes and shots
  numbered like the Shoot page (#676, #677). The endpoint takes the panel's API
  token, spends the caller's key and stops at their monthly limit. Each clip
  comes back with a one-line summary, a scene and shot, a confidence and a
  reason. Clips with no script line are filed on a scene Stanley is at least
  50% sure of, marked *Stanley's guess*; **Accept his guesses** files them as
  if by hand. Unsure ones stay in Unsorted with a *File under* link. Summaries
  show under each clip's name, are kept in ``Footage/<id>.json`` and go to
  Final Cut as each clip's note with the Marks.
- Silent clips (fewer than 15 words heard, such as B-roll) get four small
  stills taken on the Mac when **Ask Stanley** is pressed (#678,
  ``FrameGrabber``: JPEG, 512 pixels on the long side, spread through the
  clip). Before they are sent, the panel asks
  ``POST /api/storyboards/{id}/footage/brief/estimate`` (same body, nothing
  spent) and shows what will go and what it will cost, with **Send** and
  **Cancel**. Stills go with the brief, at most 4 a clip and 32 a call; the
  model says what is seen and matches it to the shots' titles, directions
  and notes. With no AI model connected, the estimate says so and the Mac's
  own image labels (``VNClassifyImageRequest``) are matched to the shots
  instead (``pictureLabelBrief``), marked *guessed from its pictures*.
- **Draft the story…** (#680) is for footage filmed without a script. The
  panel sends every clip in filming order (at most 60) with Stanley's summary
  and its words as timed lines (``[0:12] so the left leg``) to
  ``POST /api/storyboards/{id}/footage/story`` (deep tier, task
  ``footage_story``), after showing the cost from ``…/story/estimate``. The
  draft follows a story shape (``GET /api/footage/story-shapes``, the same 12
  as the script's Story panel, or Stanley's choice): scenes with a beat and a
  purpose, each with *selects*, parts of clips in playing order. The editor
  renames scenes and takes out selects or scenes, then **Add after the
  script** or **Replace the script** (``…/story/apply``; the old script is
  kept as a version). Each select becomes a shot: ``! TALKING HEAD`` with the
  words said (so the matcher finds the take) or ``! B-ROLL``, a ``## title``
  and a ``// Clip: C0002_walk 0:10-0:22.5`` line. When the outline reloads,
  silent clips named on those lines are filed under their shot
  (``storyFiling``), and the rough cut uses only the part named.
- **Find what's missing…** (#705) sends the same clips plus, for each shot,
  the names of the clips filed under it, to
  ``POST /api/storyboards/{id}/footage/gaps`` (deep tier, task
  ``footage_gaps``) after a cost line from ``…/gaps/estimate``. The plan in
  the prompt carries each scene's beats. Each gap has a kind (said but not
  shown, story, cutaway, not filmed), the scene and the shot it should follow,
  a title, a camera direction and why. The editor unticks what they don't
  want; ``…/gaps/pickups`` adds the rest as shots with status ``pickup``, the
  reason as the shoot note and a ``// Pickup:`` line, and merges them into the
  script.
- **Best takes…** (#679) sends every line with a keeper and at least one
  complete repeat (at most 40 lines, 8 takes each, in filming order) to
  ``POST /api/storyboards/{id}/footage/best-takes`` (quick tier, task
  ``footage_takes``): each take's clip, length, words a second and the words
  heard with pauses over half a second written in (``heardWords``). Paths
  and marks stay on the Mac (``LineTakes``). Picks that differ from the
  keeper are ticked, except lines chosen by hand; **Use picks** chooses them
  exactly as a click in the Takes tab would.
- In the rough cut (#706), a clip filed under a ``B-ROLL`` shot that comes
  straight after a spoken piece in the same scene rides above that piece on
  a connected storyline, ending with it, from the part its ``// Clip:`` line
  names (``layBRollOver``). One B-roll a spoken piece; more stay in the cut.
- **Refined cut** (#707). After a project is dropped on the Footage tab
  for the timeline check, ``refineChanges`` lists what could come out of
  each clip on its main storyline, from the words heard in it: dead air
  before the first word and after the last (a quarter second left), pauses
  over 0.7 s between words (a fifth of a second of breath left each side),
  filler words (um, uh, er, erm, ah, hmm), and false starts and spoken
  slates the Footage tab marked that are still in. Clips with fewer than
  three words (B-roll on the storyline) are left alone. Each change has a
  reason and a tick box, by kind or one by one. ``refinedCut`` takes the
  ticked ones out; media clips connected above or below the storyline
  (now read into ``DroppedTimeline.connected``) move with the time they sat
  over and lose any part over a cut. A chapter marker, with the scene's
  beats, starts each scene. The **Refined cut** badge drags it into Final
  Cut as a new project named after the dropped one plus "refined"; the
  dropped project is not changed. The panel shows how much came out against
  the project's target length and which scenes still run well over plan.
  It does not cut lines to reach a target: that stays the editor's choice.
  Multicam clips come back as plain clips of the angle that was seen, and
  titles and effects are not carried.
- ``Trimmer`` marks each clip up from its words and silences (#609). The
  keeper of a line is its last complete take (85% of the line's words) in the
  whole event, clips taken in the order filmed; earlier complete takes are
  repeats and partial ones false starts. A line restarted inside one take
  ("today we build a, today we build a robot arm") keeps only its last run.
  Three or more words in a row that are in no take are off script. Keepers get
  a quarter-second handle where nothing is in the way, and no two marks
  overlap. Each row draws the marks as a ribbon (the grey bar itself is sound
  with no words in it, and silence is a dark gap cut out of it); **Keep another take** in the
  row's menu swaps a repeat with the keeper, remembered per project.
- The header shows filmed time, keeper time and the script's planned length,
  and each scene its keepers against its planned length.
- Drag **Marks** from the header onto a library in Final Cut (#610, #608):
  ``footageFCPXML`` writes an ``event`` whose ``asset-clip`` elements carry
  ``rating`` ranges (keepers ``favorite``; false starts, repeats and silence
  ``reject``; off-script talk is left unrated), a ``keyword`` per scene
  ("2 Wiring the servo") and the Scene field. The event is named after the
  one the clips were dragged from, and times are counted from each clip's
  timecode start, both read from the FCPXML Final Cut hands over
  (``droppedEvent``). Clips added from Finder have neither, so the event is
  named "<project> footage" and times count from zero.
- Drag **Rough cut** from the header onto an event (#613): ``roughCut`` lays
  the keepers out in script order and ``roughCutFCPXML`` writes them as a new
  ``project``, so no project of the editor's is changed. Lines said one after
  the other in one clip (half a second apart at most) stay one clip. A shot
  with no keeper takes the clips filed under it by hand, cut to its planned
  length, or becomes a ``gap`` named "Missing: shot 2.3 Close up" with a to-do
  marker. A clip filed under a shot that has keepers is B-roll, connected
  above the shot's first keeper. Each scene's first piece has a chapter
  marker, a keeper that says less than 85% of its line a to-do marker, and
  every piece a note "FilmColab shot <id>" for reading the project back
  (#154). The timeline takes its size and frame rate from its first clip
  with a picture.
- ``AngleFinder`` groups clips that recorded the same moment on different
  cameras (#611). Each clip has a camera role from what its file says or how
  it is named: **Main** (anything with a picture that is not one of the
  others), **Sound** (no picture), **iPhone** and **Insta360**. Two clips
  with different roles are one moment when the same words are said the same
  time apart in both (at least eight words, and half of those said while
  both were recording); a clip with too few words is grouped by the cameras'
  clocks when at least half of the shorter clip overlaps. One camera is never
  two angles. The group's lead is the main camera, else the sound recorder:
  ``shareTakes`` files every angle under the lead's scenes and has only the
  lead's take of a moment judged, and ``shareMarks`` copies the lead's marks
  onto the other angles at their own times, so every angle keeps and rejects
  the same moments. A row in a group has a badge such as "Main, 3 angles".
- The start worked out from the words is made exact by the sound. A clip's
  record keeps how loud each fiftieth of a second was (``SoundEnvelope``, one
  byte a window); where both clips of a pair have it, ``tightenLag`` slides
  one over the other within half a second of the words' answer (five seconds
  of a clock's) and takes the best match, to a fraction of a window. Sound
  that matches poorly is ignored. Clips read before this keep the words'
  offset until they are read again.
- Multicam (#612). With the **Marks**, every clip of a group gets its
  camera's angle name in Final Cut's Camera Angle field
  (``com.apple.proapps.angle``), its Camera Name
  (``com.apple.proapps.mio.cameraName``) and one keyword for the group
  ("Angles: 2 Wiring (C0012)"), so the group is easy to select. The pencil
  beside **Multicam** renames an angle for every project (``AngleNames``). A
  comma in a keyword would make two keywords of it, so it is left out.
  Drag **Multicam** onto an event for one multicam clip per group
  (``multicamFCPXML``): a ``media`` with a ``multicam`` and one ``mc-angle``
  per camera, each clip placed by how far apart the cameras started, on the
  lead camera's frames and played from its own first frame, so cameras at
  different frame rates line up. Two overlapping clips from one camera get
  two angles ("Insta360 2"). The main camera is seen and heard; with no main
  camera the sound recorder is heard and the first camera with a picture
  seen. The rough cut uses a group's multicam clip (``mc-clip``) where a
  keeper's clip is one of a group, so the angle can be switched on the
  timeline.
- A spoken slate (#617). ``spokenSlate`` reads "scene three, shot two, take
  one" in a clip's first fifteen seconds: "scene" and a number, or "shot" and
  a number with a point ("shot two point one", "shot 2.1"), then a shot and a
  take in either order. Number words and digits both work. "Scene three" with
  nothing after it only counts as a clip's very first words. The clip is filed
  where the slate says, ahead of its other words and behind a filing by hand,
  and shows "slate: scene 3, shot 2, take 1". The slate itself is a rejected
  range (``TrimKind.slate``).
- Silent B-roll (#616). A shot remembers when it was last marked Filmed
  (``cards.filmed_at``, sent as ``filmed_at`` with the hierarchy). An unsorted
  clip with fewer than three words and a filming time is offered
  (``suggestByFilmingTime``) to the first shot ticked after it started and
  within half an hour of its end, so every clip filmed since the tick before
  goes to the same shot; with no such tick, to the scene whose clips it was
  filmed between. It is a **File under** link, never filed silently, and
  filing it somewhere else by hand is remembered like any hand filing.
- Checking a cut already started (#614). Drop a Final Cut project on the tab:
  ``droppedTimeline`` reads the clips on its main storyline (``asset-clip``,
  ``clip``, ``sync-clip`` and ``mc-clip`` through the angle that is seen;
  connected clips, titles and gaps are left out) with the stretch of each
  media file in use. Its clips join the project's footage and are read.
  ``checkTimeline`` then lists lines not in the cut, lines in it twice, each
  scene's length against its plan, the total against the project's target
  length, and leftovers: a line said again, a false start, a silence of two
  seconds or more, a slate. A line is in the cut when at least half of one of
  its takes is. Where each shot first appears is sent to
  ``PUT /api/storyboards/{id}/sequence-starts/{card_id}`` under the project's
  name, so the Script tab follows the real cut without tapping Starts here.
  A start tapped by hand is kept: the panel remembers the starts it sent
  (``sentStarts`` in ``Footage/<id>.json``) and only moves those.
- The tab's numbers go to FilmColab for the Edit page (#615). A few seconds
  after the sorting settles the panel sends
  ``PUT /api/storyboards/{id}/footage/summary``: clip, unsorted, filmed and
  keeper totals, and for each shot its coverage (``covered``, ``partly``,
  ``not_found``), take count and keeper seconds. No media and no words. The
  row in ``footage_summaries`` is replaced each time. ``GET`` returns it scene
  by scene; the Edit page shows it under **Footage**, its next step names
  shots with no footage, and the edit checklist (and MCP
  ``get_edit_checklist``) lists them as kind ``footage``. A shot cut from the
  edit needs none, and one already listed as a pickup is listed once.
- The tab says what to do next. Before any clip is added it lists the four
  steps (add clips, check the sorting, see what to keep, send it to Final
  Cut). When fewer than half the clips were filed, ``footageAdvice`` says why
  in a banner: nothing is said in the clips, the script has far fewer spoken
  words than the clips (notes, or a video filmed without a script), or none
  of its lines were heard. ``suggestScenes`` offers a scene for a clip that
  says no line of the script but uses at least three words of one scene's
  titles, notes and directions, clearly more than of any other scene; the
  row shows **File under 3 Getting the wiring right**, which files it by hand.
- Story beats (``// Beat: Hook`` lines, written by the story helper cards)
  show in the tab as the footage to tell the story with. The cards hierarchy
  carries each scene's ``beats`` (``app/services/story_beats.py``). A **Story**
  strip above the scenes lists the beats in order: green when a take is kept
  (or clips are filed under a scene nothing is said in), amber when clips are
  filed but no line has a keeper, dashed when there is no footage. Clicking a
  beat goes to its scene. One line says which beats still need filming. Each
  scene's header and the folder menu show its beats, and the rough cut puts a
  "Beat: Hook" marker on the scene's first piece.
- **Marks** and **Rough cut** are things to drag, and look like buttons, so a
  click on either opens a short note saying where to drag it. A clip's filing
  menu is labelled **File**, and is also the row's right-click menu.
- Nothing is uploaded.

Still to come: a signed, notarised download (#152).

Shot pictures
-------------

The storyboard draws its shot thumbnails in the browser
(``app/static/js/shot_thumbnails.js``) and colours them with the theme's CSS,
so the server cannot hand them out as images. The panel loads
``/storyboards/{id}/panel-thumbnails`` in a web view that is never shown. That
page (``panel_thumbnails.js``) reads the cards hierarchy with the panel's
token, draws each shot exactly as the storyboard does, in its section's
colour, and posts every picture to the panel as a PNG
(``{type: "thumbnail", id, png}``). A picture of your own on a card is used in
place of the drawing. Until the pictures arrive, and on a server without the
page, the panel shows the plain placeholder from
``/api/storyboards/{id}/cards/{card_id}/thumbnail``.
