Accessibility
=============

FilmColab aims for WCAG 2.1 AA. These are the conventions; the tests below
hold most of them.

Focus
-----

- Every control shows a 2px ``accent`` ring, offset 1px, when it has keyboard
  focus (``:focus-visible`` in ``theme.css``). Bootstrap's own focus shadow is
  switched off so there is one ring, not two.
- Do not remove an outline without putting the ring back.
- A control that appears on hover (the actions on a character, a comment or a
  folder row) also appears when anything in its row has focus, and is always
  shown on a touch screen (``@media (hover: none)``).

Names and state
---------------

- An icon-only button has an ``aria-label`` and a ``title`` for its tooltip.
  Its icon has ``aria-hidden="true"``.
- A dialog's close button has ``aria-label="Close"``.
- A toggle is a ``button`` with ``aria-pressed``; the pressed style follows the
  attribute. An on/off setting in a form is a checkbox with ``role="switch"``.
- The storyboard sheet's tab row is a ``tablist`` of ``role="tab"`` buttons with
  ``aria-selected`` and ``aria-controls``.
- A field has a ``label``. Its error is linked with ``aria-describedby`` and
  the field carries ``aria-invalid`` (``setFieldError`` in ``app.js``).

Status and messages
-------------------

- Toasts go in ``#flash-messages``, an ``aria-live="polite"`` region. An error
  toast has ``role="alert"`` and stays until dismissed.
- The connection status in the top bar and the line under the script editor
  are ``role="status"``, so a change is read out without moving focus.
- Colour is never the only signal: an error has words or an icon as well as
  ``danger``, and status is said in words.

Colour
------

- Every text pair in ``TEXT_PAIRS`` (``tests/test_design_rules.py``) holds
  4.5:1 in Light and Dark. Add a pair when a new token is used for text.
- Do not fade text with ``opacity``: it lowers the contrast the tokens were
  checked at. Use ``muted``.

Motion
------

``prefers-reduced-motion: reduce`` cuts every transition and animation to
nothing and turns off smooth scrolling (one rule in ``theme.css``), so a new
animation needs no rule of its own. Do not use motion as the only sign that
something happened.

Checks
------

- ``npm test`` runs axe on every page template in jsdom
  (``tests/js/axe_templates.test.js``) and fails on a serious or critical
  issue. It sees the markup as served, so it catches a missing name, label or
  landmark, but not colour or layout.
- ``npm run a11y`` (``tests/a11y/axe_pages.js``) opens every page in a real
  browser in Light and Dark, signed in with a project, and runs axe with the
  WCAG 2.1 A and AA rules. It needs a running FilmColab with an empty database
  and Playwright with Chromium::

      npm install --no-save playwright && npx playwright install chromium
      DATABASE_URL=sqlite:////tmp/a11y.db python init_db.py
      DEBUG=true DATABASE_URL=sqlite:////tmp/a11y.db uvicorn app.main:app &
      npm run a11y

  Run it before merging a change to a page's markup or colours. When a page or
  a state of a page is added, add it to ``pagesToCheck`` in that file. The
  component gallery (``/gallery``) is one of the pages, which is why the
  server runs with ``DEBUG=true``.
- ``tests/test_design_rules.py`` holds the contrast of the text pairs, the
  names of icon-only buttons and ``aria-pressed`` on toggles.
