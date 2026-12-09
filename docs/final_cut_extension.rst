Final Cut Pro extension
=======================

The FilmColab panel for Final Cut Pro lives in ``fcp-extension/`` (epic #153,
Part 2). It is a small Mac app carrying a Final Cut Pro workflow extension.
In Final Cut, Window > Extensions > FilmColab opens a panel that:

- logs in with a server address and a personal API token (``fc_…``) from the
  profile page, and keeps the token in the macOS keychain
- lists your projects, with a filter
- shows the chosen project's scenes and shots: frame thumbnail, timeline
  position, length, camera direction and script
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

Still to come: a signed, notarised download (#152).
