- simplicity over complexity
- clarity over cleverness
- maintainability over optimization
- self-documenting code over comments
- small functions over large functions
- functions with single responsibility over multi-purpose functions
- sql should be stored in .sql files over inline sql
- all functions should have tests over no tests
- code coverage should be at least 80%
- add the plan of tasks to the todo.md and make sure its alwasys up to date
- use bootstrap for formatting and layout for web apps
- store html, css, js in separate files over inline in python code
- use jinja2 templating for html generation over string concatenation
- use alembic for database migrations over manual scripts
- use environment variables for configuration over hardcoding values
- use logging module for logging over print statements
- database changes should be documented in the design/database.dbml file over no documentation
- database changes should be managed using migrations over manual changes
- the markdownfilm database should be used on 192.168.2.3:5433 over other databases
 database migration documentation should be stored in design/migrations/ over other locations
- ensure the database.dbml is always updated with any schema changes over neglecting it
- document how new features work in design/epic.md over no documentation (and update this for existing features too)
- ensure deployment_tasks is updated with any new deployment steps over neglecting it
- Use Bootstrap for UI layout over custom CSS frameworks
- Separate HTML, CSS, and JS files over inline code in Python files
- Use Jinja2 for templating over manual string formatting
use uv to install manage virtual environments over other tools
- when testing, if any tests are skipped, add these as an github issue over leaving them untracked
- when new features are added or changed, update the sphinx based documentation in docs/ over neglecting documentation
- use sphinx for documentation generation over manual documentation- every pull request people would notice adds a release note in app/whatsnew/notes/YYYY-MM-DD-short-name.md ("# Feature name" then a sentence or two, see docs/whats_new.rst) over leaving it out; it shows in the What's new card after the update
- colours, spacing, radius, shadows and type sizes come from the design tokens (`var(--fc-...)`, see docs/design_system.rst) over literal values
- change app/static/design/tokens.json and run `python scripts/build_tokens.py` over editing app/static/css/tokens.css by hand
- classes in a stylesheet over inline `style=` attributes in templates (tests/test_design_rules.py enforces both rules; lower a file's allowance when you clean it)

## Writing UI text

FilmColab talks like a helpful crew member at the next desk:

- Short and in the second person: "Put the cursor on a line to comment on it."
- Sentence case for everything, including buttons, headings and dialog titles: "Add scene", "Save changes".
- A piece of work is a "project"; "Storyboard" is the pane of shots. The product is "FilmColab".
- "Log in" is the verb, on buttons and links.
- Lengths as "14s" under a minute and "1m 5s" above; timeline positions as "0:14".
- No exclamation marks, no emoji, no "Oops", no "successfully", no "Please".
- An ellipsis is one character (…) and only on something still happening: "Loading…".
- An error says what happened and what to do next: "Couldn't save the shot. Check your connection and try again." Never a bare "Failed to …".
- No toast for a result already on screen: a new shot appearing needs no "Shot created". Toast what can't be seen: "Token copied.", "JSON file downloaded."
- Counts say one or several, never "shot(s)": use `countOf(n, 'shot')` in JS.
- Messages are plain text: `showFlashMessage` does not take HTML.

`tests/test_design_rules.py` checks the mechanical parts of this.
