Design system
=============

FilmColab shares its design system with BetterCad: one purple accent, quiet
neutral surfaces, a small type scale and 32px controls. The work to move every
page onto it is epic #194.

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
     - ``--fc-color-<name>``, per theme under ``[data-theme="light|dark"]``
   * - Spacing
     - ``--fc-space-1`` to ``--fc-space-8``, ``--fc-control``, ``--fc-bar-height``
   * - Radius
     - ``--fc-radius-sm/md/lg/xl/pill``
   * - Shadow
     - ``--fc-shadow-float/pop/dialog``
   * - Type
     - ``--fc-type-<name>-size/-line/-weight`` and a ``.fc-type-<name>`` class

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

Changing a token
----------------

1. Change the value in ``tokens.json`` (and in the design system, so the two
   stay in step).
2. Run ``python scripts/build_tokens.py``.
3. Run the tests.
