What's new
==========

After an update, FilmColab shows a small card in the bottom-right corner of
every page (except the teleprompter) naming up to three changes you haven't
seen. **See what's new** opens a dialog with every change, newest day first,
with the ones you hadn't seen marked *New*. The page footer's **What's new**
link opens the same dialog at any time, and shows the running build.

- The card waits 2.5 seconds after the page loads, so it never slows the page.
- Closing the card or opening the dialog marks every note seen. The ids you
  have seen are kept in the browser (``localStorage`` key
  ``filmcolab.whatsNew.seen``).
- A first visit shows no card: the browser just remembers every current note
  as seen.
- ``GET /api/whats-new`` returns the notes and the running build; it needs no
  sign-in.

Release notes
-------------

Every pull request people would notice adds one note to
``app/whatsnew/notes/``:

- Name the file ``YYYY-MM-DD-short-name.md``, with the day you open the pull
  request, in lower case with hyphens: ``2026-12-08-whats-new.md``. One file
  per pull request, so pull requests never conflict over it.
- The first line is the feature name as a heading, in sentence case, 60
  characters at most: ``# Pinned comments``.
- Below it, a sentence or two (or a short ``- `` list) on what you can now do,
  written for the person using FilmColab, not for developers. ``**bold**`` and
  ```code``` work; nothing else does. 400 characters at most, and no
  exclamation marks.
- A fix to something already released can skip the note, or say what now
  works. CI-only, test-only and docs-only changes don't need one.
- ``tests/test_release_notes.py`` checks every file against these rules.

.. code-block:: md

   # Comments pinned to the script

   Select a word, line or passage and comment on it.
