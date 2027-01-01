Design system
=============

FilmColab shares its design system with BetterCad: one purple accent, quiet
neutral surfaces, a small type scale and 32px controls. The work to move every
page onto it is epic #194.

The reference
-------------

The design system has its own page, https://claude.ai/artifact/BGseJhXsWUREnRejWW8aQM:
the tokens, the written rules (how FilmColab talks, colour, type, spacing,
icons, motion and the six questions to answer before a bigger change) and each
component with its guidance. ``claude.md`` holds the short form of the rules
under "Building UI".

Component gallery
-----------------

``/gallery`` shows every component on one page, built from the classes the
pages use: buttons, fields, dialogs and toasts, the scene marker and shot
cards, the filmstrip, the panel head and sheet tabs, the project tile and the plan
card, type and colour. It has its own Light and Dark buttons. It is served only
when ``DEBUG=true``; otherwise the address answers 404.

- Copy markup from ``app/templates/gallery.html`` when you build a screen.
- A new component goes in the gallery in the pull request that adds it.
  ``app/static/css/gallery.css`` lays the page out and styles no component.
- The gallery is one of the pages ``npm run a11y`` checks, so a component that
  fails contrast or lacks a name fails there before it reaches a page.

Screenshot check
----------------

``npm run visual`` (``tests/visual/screenshots.js``) takes a screenshot of the
gallery and of the main pages in Light and Dark and compares each with a saved
one. It needs what ``npm run a11y`` needs (see :doc:`accessibility`), with the
server started with ``DEBUG=true``.

The saved screenshots are in ``tests/visual/baselines/`` and are not in the
repository: fonts differ between machines, so each machine makes its own. To
check a change, run it once on ``main`` to save them, then on your branch::

    npm run visual               # compare; a missing screenshot is saved
    npm run visual -- --update   # accept the pages as they look now

A page that has drifted fails the run and is written beside its baseline as
``<name>.actual.png``. Text that changes with the clock is hidden first.

Tokens
------

``app/static/design/tokens.json`` is FilmColab's copy of the design system's
tokens: colours for the Light and Dark themes, type styles, spacing, radius and
shadows. Every token has a usage note that says where it belongs.

``app/static/css/tokens.css`` is generated from it and loaded before every other
stylesheet. Never edit it by hand::

    python scripts/build_tokens.py           # write tokens.css
    python scripts/build_tokens.py --check   # fail if it is out of date

The test suite fails when ``tokens.css`` is stale.

.. list-table::
   :header-rows: 1

   * - Token family
     - CSS variable
   * - Colour
     - ``--fc-color-<name>`` (and ``--fc-rgb-<name>`` as ``r, g, b``), per theme under ``[data-theme="light|dark"]``
   * - Spacing
     - ``--fc-space-1`` to ``--fc-space-8``, ``--fc-control``, ``--fc-bar-height``
   * - Radius
     - ``--fc-radius-sm/md/lg/xl/pill``
   * - Shadow
     - ``--fc-shadow-float/pop/dialog``
   * - Type
     - ``--fc-type-<name>-size/-line/-weight`` and a ``.fc-type-<name>`` class
   * - Layer
     - ``--fc-layer-panel/float/overlay/menu/toast/top`` for ``z-index``

Bootstrap
---------

Bootstrap stays for layout, dialogs and menus. ``app/static/css/theme.css``
points Bootstrap's own CSS variables at the tokens, so ``.btn``, ``.card``,
``.modal``, ``.dropdown-menu``, ``.form-control``, ``.badge`` and ``.alert``
take the design system's colours, radius, shadows and 32px control height.
``base.html`` loads Bootstrap, then ``tokens.css``, then ``theme.css``, then the
page's own stylesheets.

- ``btn-primary`` is the one primary action of a view (an ``accent`` fill).
- ``btn-light`` is every other button: quiet, with a hover fill. A toggle that
  is on has ``.active`` and ``aria-pressed="true"`` and shows ``accent-soft``.
- ``btn-danger`` and ``btn-outline-danger`` are for deleting; ``btn-link`` for
  a link that must be a button.
- One size: 32px. There is no ``btn-sm`` or ``btn-lg``, and no other variant;
  a test fails on one.
- An icon-only button has an ``aria-label`` (and a ``title`` for the tooltip).
- Scripts and styles from the CDN are pinned to an exact version; a test
  fails on an unpinned one.

Scales
------

- Type: ``micro`` (11px) is the smallest text anywhere. ``small`` (12px) for
  notes and card text, ``ui`` (13px) for controls, ``panel-title`` (14px, 600)
  for panel and dialog headings, ``page-body`` and ``page-title`` on pages,
  ``script`` for the script editor. Weight carries the hierarchy, not size.
- Radius by role: ``sm`` on controls and rows, ``md`` on cards, menus and
  dialogs, ``lg`` on floating things such as toasts, ``pill`` on badges.
- Shadows: ``float`` for a raised card, ``pop`` for menus, toasts and anything
  being dragged, ``dialog`` for dialogs. Nothing else casts one.
- Layers: local stacking inside a component uses small numbers; anything that
  must sit over the page uses a ``layer-*`` token.

Colour rules
------------

- ``accent`` is the only brand colour: the primary button of a view, a pressed
  toggle, the selected row, links and the focus ring.
- Surfaces step back by darkness: ``bar`` (cards, menus, inputs) in front of
  ``rail`` (side panels) in front of ``stage`` (the page).
- ``danger`` means an error or Delete, and always comes with a word or an icon.
  The playhead is ``playhead``, never red.
- A scene keeps one of the eight ``scene-*`` colours in both themes; text on it
  is ``on-scene``.
- The script editor highlights with the ``script-*`` colours and the
  teleprompter reads from ``prompter-*``.
- Text pairs hold 4.5:1 in both themes.

Rules the tests enforce
-----------------------

``tests/test_design_rules.py`` fails when:

- a stylesheet other than ``tokens.css`` holds a literal colour (a hex value,
  ``rgb()``, ``hsl()``, ``white`` or ``black``);
- a template holds a ``style="..."`` attribute (the verification email is
  exempt: it is sent as one self-contained file);
- a text pair listed in ``TEXT_PAIRS`` drops under 4.5:1 in either theme.
- a script under ``app/static/js`` holds a literal colour or writes
  ``.style.display``. Show and hide with the ``hidden`` attribute (one rule in
  ``theme.css`` makes it win over any class) and give looks to a class; a
  script sets only what it has to work out, such as a position or a width.

It also fails when a ``font-size``, ``border-radius``, ``box-shadow`` or
``font-family`` in a stylesheet is not a token. The exceptions are resets
(``0``, ``none``, ``inherit``), circles (``50%``), sizes in ``em`` (relative to
their parent) and the teleprompter's reading size and face.

Every stylesheet and template is at zero literals now, and a new file starts
there. The allowance lists in the test are empty and should stay empty.

Themes
------

There are two themes, Light and Dark, from the same tokens.
``app/static/js/theme.js`` is loaded in ``<head>`` before the stylesheets and
sets ``data-theme`` on ``<html>`` (with Bootstrap's ``data-bs-theme``), so a
dark page never flashes light. The account menu offers **Light**, **Dark** and
**System**; System follows the device's ``prefers-color-scheme``, also while
the page is open. The choice is stored in ``localStorage`` under
``filmcolab.theme`` and on the profile (``users.theme``, through
``PUT /api/auth/me``). A browser that has no choice yet takes the profile's.

A style that reads its colours from tokens works in both themes with no extra
rules. Do not write ``[data-theme="dark"]`` overrides in page stylesheets: add
or change a token instead. The teleprompter does not load ``theme.js`` and
keeps its own dark surface in both themes.

Logo and favicon
----------------

The FilmColab mark is a white clapperboard with an F on an ``accent`` purple
(``#7c3aed``) rounded square. ``app/static/img/logo.svg`` is the master, drawn
by hand on a 64 by 64 grid with the F as a path, so it needs no font. The top
bar shows it at 24px beside the name (``.app-bar-logo``) and the home page at
64px. The mark keeps its own colours in both themes.

``partials/favicon.html`` names the tab icons in every page's ``<head>``:
``favicon.ico`` (16, 32 and 48px), ``logo.svg``, ``favicon-16.png``,
``favicon-32.png`` and ``apple-touch-icon.png`` (180px, square corners and no
transparency, because iOS rounds the corners itself). ``/favicon.ico`` and
``/apple-touch-icon.png`` are also served at the root. When the mark changes,
export the PNGs and the ICO again from ``logo.svg``.

App shell and names
-------------------

``base.html`` gives every page the same shell: a skip link, a 46px top bar
(``.app-bar``) with the brand, **Projects** and the account menu, the page in
``<main id="main">``, and a one-line footer (``.app-footer``). A page that
fills the window, such as the project page, sets ``class="app-workspace"`` on
``<body>`` through the ``body_attrs`` block; the footer is hidden there and
**What's new** is in the account menu.

The grid button before the brand is the app switcher (``app_switcher.js``): a
menu of Kev's other Power Tools, signed in or not. It reads the shared list at
``https://kevspowertools.com/apps.json`` when it is opened and shows the copy in
the script until that arrives, or when it can't be read. Only ``https``
addresses on Kev's own sites become links (``APP_SWITCHER_SITES``).

The product is **FilmColab**. One piece of work is a **project** in every
label, message and page title. **Storyboard** is the name of the pane that
shows a project's shots. Code, routes and tables keep ``storyboard``. Labels
are sentence case ("New project", "Log in"). Tests in
``tests/test_design_rules.py`` check the shell and the names.

Script colours
--------------

The script editor colours each kind of line from a ``script-*`` token, and the
same token colours that command's icon in the slash menu:

==========================  ==========================  =====================
Line                        Class                       Token
==========================  ==========================  =====================
``### INT. LAB - DAY``      ``.hl-scene`` (weight 600)  ``script-scene``
``! WIDE SHOT``             ``.hl-shot``                ``script-shot``
``## Kettle boils``         ``.hl-shot-title``          ``script-shot-title``
``@KEV``                    ``.hl-character``           ``script-character``
``(to camera)``             ``.hl-parenthetical``       ``script-parenthetical``
``// Duration: 14s``        ``.hl-comment``             ``script-comment``
``---``                     ``.hl-separator``           ``script-separator``
a line with no shot         ``.hl-error``               ``script-error``
==========================  ==========================  =====================

Selected text sits on ``script-selection``; the current line's band is
``accent-soft`` with a ``playhead`` edge. Every text token is in the contrast
test on ``bar`` and on ``accent-soft``, in both themes.

Project page layout
-------------------

The project page (``storyboard_detail.html``, ``body.app-workspace``) fills the
window: nothing on it is sized from a viewport sum, and the window itself
never scrolls.

- **Top bar.** ``base.html`` has two blocks, ``bar_context`` and ``bar_tools``.
  The project page fills them with the project name, the live status
  (``.live-status``: a dot and a word in ``muted``) and its tools.
- **Workspace.** ``.workspace`` is a flex column holding
  ``.split-pane-container`` with the Script pane and the storyboard sheet. Each pane scrolls its own content.
- **The script has no head.** Its history and format hint are
  ``.status-bar-tool`` buttons at the end of the status line, and the text is
  a centred column of about 80 characters (``--script-column``).
- **Pane heads.** ``.editor-header`` holds an ``h2.panel-title`` and 32px
  controls. Add scene is the one primary button.
- **Filmstrip.** Folded in the Script view, the sheet shows ``.filmstrip``:
  one row of the shots' pictures in script order, a ``.filmstrip-group`` for
  each section with its name, its time and a 2px line in its scene colour.
  The picture at the playhead is outlined in ``playhead``. A press on a
  picture or a name moves the script and the playhead there. It replaced the
  timeline band, so there is no zoom and nothing to hide. A phone folds the
  sheet to its bar alone.
- **Time rail.** ``.time-rail`` is the timeline at rest: a 6px line under the
  status line, a ``.time-rail-part`` for each section in its scene colour, as
  wide as its share of the planned time, and a ``playhead`` tick. Under a
  pointer or on keyboard focus its track grows upward to a 30px band with
  each section's name and time and the total, over the status line, so
  nothing below moves; it shrinks when the pointer leaves. Where there is no
  hover (``@media (hover: none)``) a tap opens it (``.is-open``), a tap on a
  section jumps there and closes it, and a tap anywhere else closes it. A
  section under 88px drops its time. A press moves the script and the
  playhead to that section. No ruler, no zoom, no switch.
- **Outline.** ``#script-outline`` is an optional tree of the sections and
  their shots in the left margin of the script pane, 264px wide on ``rail``.
  It is closed until the Outline button on the status line (or Alt+O) opens
  it, and the choice is kept on the device. Rows are buttons with
  ``role="treeitem"``: a section has its colour square, name and time and
  folds from its chevron; a shot has its title and length. The row at the
  playhead wears ``accent-soft`` and ``aria-current``. Open, the script's left
  gutter is never narrower than the outline. Under 1100px it is not offered.
- **Storyboard sheet.** At every width the script fills the column and the
  storyboard is a pull-up sheet under it (``storyboard_sheet.js``, ported from
  the console sheet in Snakie). ``.split-pane-container`` is a grid: the
  script, then ``.sheet-bar`` (the sheet's rounded top, with its grip), then
  the storyboard, whose row is ``--sheet-size`` percent of the column, set on
  ``.workspace``. The stops are the bar with the filmstrip under it (100px), 45% and 78%; a drag rests where
  it is let go unless a stop is within 40px. The bar has ``touch-action:
  none`` and uses pointer events, so a mouse and a finger both drag it, and
  the grip is a ``slider`` that the arrow keys step. There is no side-by-side
  split and no Script toggle.
- **Sheet tabs.** The sheet's bar carries a ``tablist`` of ``.sheet-tab``
  buttons at every width: Shots, Lists, Notes and PDF (``sidebar.js``). The
  PDF tab is permanent because Kev asked for the rendered script on the sheet
  (December 2026); it costs the page nothing, since the PDF is only made when
  the tab opens. Another panel
  gets a tab of its own only when the project calls for it: Characters in the
  film writing style, Comments (with ``.sheet-tab-count``, the open threads)
  once the project is shared or has a comment. A panel without a tab opens
  from elsewhere (Presenters from the Lists chooser, Comments from the
  "..." menu) and shows its tab while it is open. Do not add another
  permanent tab: add a list or a menu item. With a mouse on a window 768px or
  wider the bar is 36px (``--sheet-bar-height``, ``sheetBarPx()``); for a
  finger it stays 54px. The sheet's body holds the storyboard or the
  chosen panel; ``data-view`` on ``.workspace`` is ``storyboard`` or
  ``panels``. There is no rail, side panel column, resize divider or maximise:
  the sheet's stops size a panel. Alt+1, Alt+2 and so on pick the tabs on
  show, in order, and the tooltips say which; the row scrolls sideways when it does not fit, and Add scene
  shows on the Storyboard tab only.
- **Top bar.** The project page's bar holds the name, the stage switch, the
  next step and one "..." menu with every tool (Share, Teleprompter, Cuts,
  the exports, Edit details, Archive, Delete). No tool
  gets a button of its own in the bar: a new one goes in the menu or on its
  stage's page.
- **Views.** ``data-project-view`` on ``.workspace`` is ``script`` or
  ``storyboard`` (``showProjectView``). In the storyboard view the script
  pane shows only its status line and the sheet takes the rest.
- **Narrow windows.** At 992px and below the top bar keeps the name and the
  "..." menu, and at 768px the stage button and next step take a second row. The
  sheet's tabs drop their icons and Add scene becomes an icon. Focusing the script folds the sheet to leave room for an
  on-screen keyboard.

Scenes and shot cards
---------------------

- **Scene colour.** A scene wears one of ``scene-1`` to ``scene-8`` by its
  position, repeating after eight. ``.scene-colour-N`` (in ``theme.css``) sets
  ``--scene``; the filmstrip group, the square in a section's head and the
  strip on a project tile read it. There is no tinted lane behind the shots.
- **Section head.** ``.scene-marker`` sits above its shots: the square, the
  number and name in ``small`` strong, the time in ``micro`` ``muted``, and a
  "..." menu (Add shot, Rename, Edit, Delete). It never makes a section wider
  than its shots: a long name is cut with an ellipsis. Text on a scene colour is ``on-scene``. Never build a colour in script.
- **Shot card.** On ``bar`` with a 1px ``line`` border and ``radius-md``. No
  lift on hover: the border turns ``accent``. Title in ``ui-strong``, text in
  ``small``, length in ``micro`` with tabular numerals. The card under the
  playhead gets the ``playhead`` ring. A card being dragged
  (``.shot-card-picked``) wears an ``accent`` ring and the ``pop`` shadow. On
  a touch screen a card is picked up only after a 250ms press and hold, so a
  swipe scrolls; a mouse drags at once.
- **Shot colour.** A person can tint a shot card with one of eight pastels,
  ``shot-rose`` to ``shot-sand`` (issue #22). ``.shot-colour-NAME`` (in
  ``storyboard.css``) sets ``--shot-colour``, which the card's background and
  its swatch read; text on it stays ``ink``. The swatches
  (``.shot-colour-swatches``) are "No colour" then the eight, the current one
  with a 2px ``ink`` border, in the card's menu and in Edit shot.
- **Shot thumbnails.** ``shotThumbnailSvg(card)`` in ``shot_thumbnails.js``
  draws a card's picture as one 320 by 180 ``svg.shot-thumb``: a ``g.th-layer``
  for each layer, back to front in six slots (setting, subject, props,
  screen, text, badge). The art holds no colours. Each shape wears a ``th-*``
  class from ``theme.css``, mixed from the theme's tokens and ``--scene``, so
  a picture takes its section's colour and follows the theme; outside a
  section the accent stands in. Hair, a monitor and faces stay dark or light
  in both themes. On a card the picture is named ("Shot 3"); in the
  filmstrip it is decoration, since the button carries the name.
  ``composeThumbnailLayers(card)`` picks the layers from the shot's kind, its
  ``// B-roll:``, ``// Part:`` and ``// On screen:`` lines, its title and its
  words; the examples in ``tests/fixtures/shot_thumbnails.json`` are the rules.
  Every drawing is listed by name under "Shot thumbnail art" in the gallery
  (``thumbnailArtList()``): nine settings, five subjects, seventeen props,
  and the screen, text and badge layers. A new drawing needs a function in
  ``THUMBNAIL_ART``, a name in ``THUMBNAIL_ART_NAMES`` and only ``th-*``
  classes for colour.
  The layer editor (``thumbnail_editor.js``) lists a shot's layers in the
  Edit shot dialog. Layers set there are saved in
  ``placeholder_config.layers`` (``hidden`` layers included) and win over
  the automatic picture; ``thumbnailLayerWith`` turns a choice (framing,
  side, size) into the numbers a drawing takes. A new drawing appears in
  the editor's pickers by itself.
- **Card actions.** Edit, Edit thumbnail and Delete are in a "..." menu. It
  and the section's "..." show when the card or section is pointed at or has
  the keyboard focus, and always where nothing can hover (``@media (hover:
  none)``), so nothing is reachable by hover alone.
- **Adding a shot.** There is no "+" column. A shot is added from the dot
  beside a card, the section's "..." menu, or the one quiet "Add a shot" line
  (``.add-shot-line``) in an empty section. Add section, in the sheet bar, is
  the one add button always on show.
- **Card footer.** One line: the kind, then the status, and the length at the
  far end, with no icon and no rule above it. A shot named only by its ``!``
  line (SHOT, TALKING HEAD) shows its title in sentence case.

Projects page
-------------

``storyboards.css`` styles the page from the tokens only.

- A **project tile** (``.project-tile``) sits on ``bar``. Its strip
  (``.project-strip``) has one block per scene, coloured ``scene-1`` to
  ``scene-8`` in order (``.scene-colour-N``, repeating after eight) and as wide
  as that scene's share of the shots. Under it are the name in ``ui-strong``
  and two ``small`` ``muted`` lines: "3 scenes, 5 shots, 0:59" and
  "Edited 2 days ago". The name is the link; the whole tile opens it.
- A tile's actions are in one "..." menu that is always visible.
- ``GET /api/storyboards`` returns ``scene_shots`` (shots in each scene, in
  order), ``duration_seconds`` (a shot with no duration counts as 3 seconds)
  and ``edited_at`` for each project.
- The **plan notice** (``.plan-notice``) is ``warn-ink`` on ``warn-soft``. It
  shows only when the plan is full, and New project points to it with
  ``aria-describedby``.
- The **empty state** (``.empty-state``) is one sentence and the primary button.
- The **folder panel** is on ``rail`` with 32px rows; the selected row is
  ``accent-soft``. It lists folders only.

Writing UI text
---------------

FilmColab talks like a helpful crew member at the next desk.

- Short and in the second person: "Put the cursor on a line to comment on it."
- Sentence case for everything, including buttons, headings and dialog
  titles: "Add scene", "Save changes".
- "Log in" is the verb, on buttons and links.
- Lengths as "14s" under a minute and "1m 5s" above; timeline positions as
  "0:14".
- No exclamation marks, no emoji, no "Oops", no "successfully", no "Please".
- An ellipsis is one character and only on something still happening:
  "Loading…".
- An error says what happened and what to do next: "Couldn't save the shot.
  Check your connection and try again." Never a bare "Failed to …".
- No toast for a result already on screen: a new shot appearing needs no
  "Shot created". Toast what cannot be seen: "Token copied."
- Counts say one or several, never "shot(s)": ``countOf(n, 'shot')``.

Toasts come from ``showFlashMessage(message, type)`` in ``app.js``. The message
is plain text. A toast is one quiet surface; its kind (``success``, ``info``,
``warning``, ``danger``) shows as an icon, with a word for screen readers. An
error stays until it is dismissed; the others go after five seconds.

Dialogs and Undo
----------------

Scripts never call the browser's ``alert``, ``confirm`` or ``prompt``: those
boxes ignore the theme and block the page. ``app/static/js/dialogs.js``, loaded
on every page, has three helpers instead:

``askConfirm({ title, body, confirmLabel })``
    A yes or no dialog; resolves ``true`` or ``false``. The title says what
    will happen ("Delete scene 2 and its 3 shots?"), the button names the
    action ("Delete scene"), and focus starts on Cancel.

``askText({ title, label, value, multiline })``
    A dialog with one field; resolves the trimmed text, or ``null``.

``showUndoToast(message, { undo, commit })``
    Says what was done and offers Undo for six seconds. ``commit`` runs when
    the time is up or the page closes; ``undo`` runs instead if Undo is
    pressed.

Which to use:

- **Naming** a new thing happens in place, on the thing itself, with a
  starting name already saved (``renameInPlace`` on the project page).
- **Deleting** something small and easy to make again (a shot, an empty scene,
  a comment, an unused character) happens at once with an Undo toast. Hide it
  locally, keep its id in a pending set that the loader filters out, and
  delete on the server in ``commit``.
- **Deleting** something that takes other things with it, or that cannot be
  brought back (a scene with shots, a character who speaks in the script, an
  API token), asks with ``askConfirm`` first.

Settings dialog
---------------

Profile and Billing open in a dialog over the page you are on, so closing it
puts you back where you were working. ``app.js`` turns a click on any
``/profile`` or ``/billing`` link, ``/profile#ai-coach`` included, into the
dialog, fetching ``app/static/js/settings_dialog.js`` on first use so pages
pay nothing for it until then. A click with Cmd, Ctrl or Shift still goes to
the full page, and so does the link on Profile or Billing themselves.

- The dialog holds the real page in a frame, loaded with ``?embed=1``.
  ``base.html`` then sets ``html.is-embedded``, which hides the app bar,
  footer and page heading, and leaves out the quick switcher and quick idea.
- Inside the frame, Profile and Billing link to each other in place; any other
  link, and a move to the log in page, takes the whole window. Escape closes
  the dialog unless a menu or confirm box inside it is open.
- Any change sent to the API from the frame counts as a save. When the dialog
  closes after one, ``filmcolab:settings-changed`` fires on ``window``: the
  project page reloads the project (reading speed, writing style) and the AI
  coach panel checks its connection again.
- Connecting OpenRouter leaves the site. Before it goes, the page underneath
  is kept in ``sessionStorage`` (``filmcolab.settings.return``); the way back
  returns there and opens the dialog on the AI coach section.

Changing a token
----------------

1. Change the value in ``tokens.json`` (and in the design system, so the two
   stay in step).
2. Run ``python scripts/build_tokens.py``.
3. Run the tests.

Pages and forms
---------------

Log in, Create account, Verify email, Profile and Billing share one page
pattern, in ``theme.css``:

- The page sets ``class="app-page"`` on ``body`` (the ``body_attrs`` block), so
  it sits on ``stage``. Its content is in ``.page`` (640px), ``.page.page-form``
  (360px, for one form) or ``.page.page-wide`` (880px), under an
  ``h1.page-title``. Body text is ``.page-body``, no wider than 65ch.
- Content sits on a ``.page-panel`` (a ``bar`` surface with a ``line`` border).
  Sections of a panel are ``.page-section`` with a ``.page-section-title``; a
  ``line`` separates them. There are no cards, drop shadows or badges.
- A field is a ``.form-field``: the label above a 32px input, then any hint.
  ``setFieldError(input, message)`` in ``app.js`` puts the error under the field
  in ``danger``, sets ``aria-invalid`` and links it with ``aria-describedby``;
  an empty message clears it. ``checkRequiredFields(form, messages)`` marks the
  empty required fields. A toast is only for a failure no field explains.
- Status is said in words ("Active", "(not verified)", "A payment is overdue."),
  not with a coloured badge.
- Billing shows the plans as ``.plan-card``. The current one has
  ``.is-current`` (an ``accent`` outline) and says "Your plan" in place of a
  button; the next plan up is the page's one primary button. Prices use tabular
  figures.
- Parts of a page are shown and hidden with the ``hidden`` attribute, not an
  inline ``display`` style.

The verification email cannot read stylesheets or CSS variables, so
``email_theme()`` in ``app/services/email.py`` passes the Light token values
from ``tokens.json`` to the template, which writes them inline. A test fails if
the email holds a literal colour.

Teleprompter
------------

The teleprompter is always dark: ``teleprompter.html`` sets
``data-theme="dark"`` itself and does not follow the reader's theme choice.

- The reading surface is ``prompter-bg`` with the ``prompter-*`` colours for
  the script, character names, scene headings and the cue line.
- The one control bar, the More menu and the sheets use the Dark theme's
  ``bar``, ``line`` and ``ink``, and the app's own buttons from ``theme.css``.
  Play is the only primary. Mirror and Mirror phones are toggles with
  ``aria-pressed``. ``teleprompter.css`` holds no literal colour.
- A slider shows its value with a unit in tabular figures: speed in words a
  minute ("150 wpm") and size in pixels ("48 px"). The time read and the time
  left ("0:45 · 1:20 left") sit beside Play.
- Directions and the section label in the corner use ``prompter-muted``.
- A tooltip names the key, as "Play (Space)". The full list is the Keyboard
  shortcuts sheet (the "?" button or the ``?`` key); there is no legend on
  screen.
- The bar fades three seconds into play and returns on a mouse move, a click
  or a key. It stays while a control has keyboard focus, or the menu or a
  sheet is open.
- The reading typeface is a choice in the More menu, Serif or Sans, saved on
  the device with its other preferences. Neither loads a web font.
- The page has no inline handlers: ``setupControls()`` in ``teleprompter.js``
  wires every control, and the page still loads no third-party script.

The landing page's picture
--------------------------

The picture of a project on the landing page
(``app/static/img/home-project.png``) is taken from a running app, so the
front page shows FilmColab as it looks today. After a change to the project
page, run it against a development server and commit the new picture:

.. code-block:: bash

    BASE_URL=http://localhost:8000 node scripts/landing_screenshot.js

Set ``CDN_DIR`` to a ``node_modules`` folder holding Bootstrap and the other
CDN files on a machine that cannot reach jsDelivr.

The look of the app (December 2026 polish pass)
-----------------------------------------------

- Chrome is neutral grey; the accent marks only selection, focus and the
  current item. The one primary button of a view is near-black
  (``primary``/``on-primary`` tokens), near-white at night.
- The new script editor sets the script in the UI font at 16px
  (``script-read``), about 64 characters a line. Shot types and speaker cues
  are small grey capitals.
- Say each thing once: a shot card shows its kind as its name or as a grey
  tag, never both; project covers carry no words.
- Lengths are always ``m:ss`` (``formatDuration``). Script markup never shows
  in a preview: ``speakerPreview`` turns ``@KEV`` into "Kev:".
- Links inside the app are not underlined until pointed at; ``...`` buttons
  are borderless; signed-in pages have no footer.
- Empty lists use ``.empty-state``: an icon in a circle, one sentence, one
  button.
