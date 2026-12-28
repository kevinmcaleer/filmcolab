# FilmColab Project Todo List

Live work is tracked as GitHub epics with sub-issues on the [project board](https://github.com/users/kevinmcaleer/projects/20); this file is a summary and may trail it.

**GitHub Project:** https://github.com/users/kevinmcaleer/projects/20

## Epic Issues
- [Phase 1: Foundation & Setup](https://github.com/kevinmcaleer/filmcolab/issues/1) - Epic
- [Phase 2: Backend API Development](https://github.com/kevinmcaleer/filmcolab/issues/2) - Epic
- [Phase 3: Frontend Development](https://github.com/kevinmcaleer/filmcolab/issues/3) - Epic
- [Phase 4: Advanced Features](https://github.com/kevinmcaleer/filmcolab/issues/4) - Epic
- [Phase 5: Testing & Deployment](https://github.com/kevinmcaleer/filmcolab/issues/5) - Epic (closed)
- [Epic #56: Codebase review improvements](https://github.com/kevinmcaleer/filmcolab/issues/56) - Epic
- [Epic #55: Project organiser & Enhancements](https://github.com/kevinmcaleer/filmcolab/issues/55) - Epic
- [Epic #132: Share a storyboard](https://github.com/kevinmcaleer/filmcolab/issues/132) - Epic
- [Epic #194: Adopt the BetterCAD design system](https://github.com/kevinmcaleer/filmcolab/issues/194) - Epic
- [Epic #212: Run the whole YouTube workflow in FilmColab](https://github.com/kevinmcaleer/filmcolab/issues/212) - Epic
- [Epic #252: Client video review links](https://github.com/kevinmcaleer/filmcolab/issues/252) - Epic
- [Epic #303: The script markdown is the source of truth](https://github.com/kevinmcaleer/filmcolab/issues/303) - Epic
- [Epic #444: Make Edit a real stage, with the cut at its centre](https://github.com/kevinmcaleer/filmcolab/issues/444) - Epic
- [Epic #584: Live editing, see who is here and type together](https://github.com/kevinmcaleer/filmcolab/issues/584) - Epic
- [x] Sketch a video in the outline: add, rename and drag sections and shots there (#592, epic #381)
- [x] Installable app (PWA): manifest, icons, app-shell service worker, offline page, Install app menu item

---

## Phase 1: Foundation & Setup ✅ COMPLETED
- [x] 1. Setup project structure and configuration
- [x] 2. Design and document database schema (design/database.dbml)
- [x] 3. Setup database (PostgreSQL 192.168.2.1:5433) and Alembic migrations
- [x] 4. Implement core data models (User, Account, Storyboard, Card, Character, Actor, Location, Props, Scene, Shot)

**Status**: All tasks completed! See [design/phase1_summary.md](design/phase1_summary.md) for details.

## Phase 2: Backend API Development ✅ COMPLETED
- [x] 5. Build REST API foundation (Flask/FastAPI, auth, logging)
- [x] 6. Implement Storyboard CRUD API endpoints
- [x] 7. Implement Card CRUD API endpoints (create, update, delete, reorder, insert, group)
- [x] 8. Implement md2script parser integration for markdown script import
- [x] 9. Implement placeholder image generator (grey outlines, Final Cut Pro style)
- [x] 10. Build character/actor management API with @mention support
- [x] 11. Implement metadata tracking (cast, props, locations per card)
- [ ] Stripe Payment Integration (deferred)

## Phase 3: Frontend Development ✅ COMPLETED
- [x] 12. Build frontend foundation (Bootstrap, Jinja2, separate HTML/CSS/JS files)
- [x] 13. Implement storyboard view UI with drag-and-drop
- [x] 14. Implement card reading/writing modes (markdown editing vs rendered HTML)
- [x] 15. Implement real-time collaboration (WebSocket/polling, conflict resolution)
- [x] Script PDF pane with md2script integration

## Phase 4: Advanced Features ✅ COMPLETED
- [x] 16. Implement Final Cut Pro XML export with placeholder scenes
- [x] 17. Build automatic lists generation (shot lists, call sheets, props lists, locations)
- [x] 18. FCPXML native caption track export (2025-11-28)
- [x] 19. Caption 2-line splitting for FCP compliance (2025-11-28)

## Phase 5: Testing & Deployment ✅ COMPLETED
- [x] 20. Setup comprehensive testing (pytest at 96% coverage, 80% floor enforced; Node tests; CI)
- [x] 21. Create deployment documentation (design/deployment_tasks.md, 2026-10-24)
- [x] 22. Polish and final integration

## Epic #55: Project organiser & Enhancements
- [x] #73 Archive and unarchive projects
- [x] #74 Project chooser folder tree
- [x] #75 Rename and delete from the project chooser
- [x] #76 Project card actions on hover
- [x] #77 Storyboard cards show only the duration in the footer
- [x] #78 Layered placeholder generator with per-card config (PR #109)
- [x] #79 Thumbnail editor panel (PR #110)
- [x] #80 MCP server and personal API tokens (PR #113)
- [x] #81 Local script PDF renderer (PR #112)
- [x] #82 One tabbed sidebar for the editor panels (PR #111)
- [x] #83 Teleprompter pair-phone QR button
- [x] #84 Mirrored display on the paired phone only
- [x] #85 Teleprompter exit button overlap
- [x] #86 Teleprompter remote control across devices (single worker)

## Epic #132: Share a storyboard
- [x] #133 Collaborator rows can't grant ownership; unique (storyboard, user)
- [x] #134 Collaborator API: add by email, change role, remove, leave
- [x] #135 Share dialog on the storyboard page
- [x] #136 Invitations by email link for people without an account
- [x] #137 Invitation page, ?next= through login, pending invites in the dialog
- [x] #138 Read-only page for viewers; editors can save notes
- [ ] #139 Enforce plan collaborator limits (waiting on the numbers)

## Script Editor
- [x] `/` slash command menu of md2script elements (from Markdown Studio)
- [x] `@` character autosuggest (also opened by `/` Dialogue)

---

## Epic #120: Storyboard page on a phone
- [x] #121 Playhead sync no longer scrolls the page on small screens
- [x] #122 Two squareish shot cards per row on phones
- [x] #123 Toolbar wraps instead of overflowing
- [x] #124 Tapping a shot card no longer opens the keyboard
- [ ] #125 Hover-only card and scene controls on touch screens
- [ ] #126 Editor pane too short on phones

## Open Issues (Backlog)
- [ ] #16 - Remove the manual duration (bug)
- [ ] #14 - Add billing auditing (feature)
- [ ] #13 - Plan Enhancements - Free Trial (feature)
- [ ] #12 - Comments (review/completion)

## In Progress
- [x] #306 - Python CI job hangs after test_web_pages.py: one event loop per test client, 60-second per-test timeout
- [x] **Storyboard UI** - Redesign scene layout from vertical swimlanes to horizontal flow (compact scenes as bordered groups, shots flow left-to-right)

## Next Priority Tasks
See the open epics on the [project board](https://github.com/users/kevinmcaleer/projects/20).

- [x] Auto-update the Docker container from each merged PR (GHCR image + Watchtower) and show a What's new card after updates

---

## Notes
- All SQL stored in .sql files
- Database changes documented in design/database.dbml
- Database changes managed via Alembic migrations
- Migration docs in design/migrations/
- Feature documentation in design/epic.md
- Bootstrap for UI layout
- Separate HTML/CSS/JS files (no inline code)
- Jinja2 for templating
- Environment variables for configuration
- Logging module (no print statements)
- Backend API is source of truth for state

## Epic #194: Adopt the BetterCAD design system
- [x] #177 Design tokens: tokens.json, generator, tokens.css
- [x] #178 Theme Bootstrap from the tokens and pin it
- [x] #179 Tokens-only and contrast tests
- [x] #180 Type, spacing, radius and shadow scales
- [x] #181 Dark theme and theme picker
- [x] #182 Buttons
- [x] #183 App shell and naming
- [x] #184 Dialogs, in-place naming and Undo for deletes
- [x] #185 UI text pass and quieter toasts
- [x] #188 Script editor colours as tokens
- [x] #189 Projects page: tiles, plan notice, empty state and folder rail
- [x] #186 Project page layout: tools on the top bar, panes fill the window, views on phones
- [x] #187 Scene colours from the tokens, calmer shot cards with a menu
- [x] #233 Phones: the storyboard is a pull-up sheet that snaps to sizes (epic #227)
- [x] #312 The storyboard sheet on desktop and tablets too (epic #227)
- [x] #213 Touch: swiping over shot cards scrolls, press and hold drags (epic #227)
- [x] #314 Characters, PDF, Lists, Notes and Comments are tabs in the storyboard sheet (epic #227)
- [x] #190 Account pages: one page pattern, errors under the field, plan cards, email from the tokens
- [x] #191 Teleprompter: one control bar of app buttons, prompter tokens, shortcuts sheet, serif or sans
- [x] #192 Accessibility: focus ring, names, reduced motion, live status, axe checks
- [x] #193 Component gallery (`/gallery`), screenshot check (`npm run visual`), design system page and "Building UI" rules

## Epic #212: Run the whole YouTube workflow in FilmColab
- [x] #196 Format, series, tags, target length, hook style and publish date on a project
- [x] #197 Shoot and Learn stages and a workflow board
- [x] #198 Workflow map per video from an editable template
- [x] #199 Shot status and a phone shoot list
- [x] #200 MCP tools for stage, steps and shot status
- [x] #201 Link published YouTube videos to a project
- [ ] #202 Connect a YouTube channel read-only and suggest matches
- [x] #203 Daily video stats, manual or CSV entry for impressions and click-through rate
- [ ] #204 Audience retention over the scenes on the timeline
- [x] #205 Performance dashboard by format, length and hook
- [x] #206 Channel learnings for agents
- [x] #207 Title and thumbnail change log
- [x] #208 Edit companion page (Script, Notes, Timeline, Comments)
- [x] #209 Production notes, cast, props and locations for the current shot
- [x] #210 Timeline tab that follows the Final Cut playhead
- [x] #211 Comments at the playhead, dragged to the timeline as markers

## Epic #303: The script markdown is the source of truth
- [x] #294 Comments typed in the script vanish after reloading
- [x] #295 Store the script markdown verbatim and load it back
- [x] #296 Merge card changes made outside the editor into the stored script
- [x] #297 Save the script in one request and sync cards on the server
- [x] #298 Recover unsaved script text after a browser crash or logout
- [x] #299 Undo and redo kept by the page, so other people's changes arriving don't wipe your history
- [x] #300 Script versions you can restore (history button above the script)
- [x] #301 Render scenes, shots and the timeline from the markdown in the browser (deletes and drags still use the card API so Undo keeps pictures)
- [x] #302 PDF, JSON export, new .md export and MCP read the stored script; FCP, teleprompter, companion and lists read the cards kept in step with it

## Epic #252: Client video review links
- [x] #236 Upload a cut and make a web proxy, poster and filmstrip
- [x] #237 Review link for a client: expiry, password, revoke, name and email
- [x] #238 Review player with frame stepping, timecode and J/K/L
- [x] #239 Notes at a frame or over a range, with a type
- [ ] #250 Scene chapters on the cut workspace (done); shots on the scrub bar and notes per shot still to do
- [x] Click the paused picture to add a note in a callout there; passcode on review links; portrait clips fit in full screen
- [ ] Versions of a cut: design approved 2026-12-09, building from #243
- [x] #243 Replies, done / won't do and live notes
- [x] Notes as Final Cut style markers on the scrub bar, and a Download markers for Final Cut (.fcpxml) button; live sync waits for #149
- [ ] #240–#251 Drawing, markers, editor overlay, replies, email, versions, approvals, reviewers, watermark, views, storyboard markers, storage

## Epic #153 Part 2: Final Cut Pro workflow extension
- [x] #148 Scaffold the extension (`fcp-extension/`, XcodeGen, macOS CI build)
- [x] #149 Panel lists projects, scenes and shots (needs a first run in Final Cut on a Mac)
- [x] #147 Single scene/shot FCPXML, whole-project FCPXML and timeline offsets endpoints
- [x] #150 Drag scenes and shots onto the timeline
- [x] #141 FCPXML export: story order, note cards off the timeline, no library location, generator tests
- [x] #151 Follow the playhead
- [ ] #152 Distribute (Developer ID, notarised)

## Epic #56: Scene and shot hierarchy follow-ups
- [x] #58 Exports, lists and GET cards in story order (scene, then its shots)

## Epic #337: Teleprompter and script in the Final Cut panel
- [x] #338 Hosted pages sign in with the panel's API token (#token=)
- [x] #339 Script tab that follows the playhead
- [x] #340 Teleprompter tab
- [x] #341 Pair a phone with a QR code in the panel

## Epic #484: A quick projects page you can read at a glance
- [x] #472 Compress and cache the app's own files
- [ ] #471 Open a project faster
- [ ] #470 Show the projects page at once, without a spinner
- [ ] #474 New project in place
- [ ] #473 Tile actions happen at once, with Undo
- [ ] #479 Covers
- [ ] #478 Home view with Pinned and Recent
- [ ] #480 Folders become Series and Seasons
- [ ] #481 Series editing without dialogs
- [ ] #482 Series shelves with drag and drop
- [ ] #475 Add scenes and shots without waiting
- [ ] #483 Find as you type, and keys
- [ ] #476 Quick switcher
- [ ] #477 Speed check in CI

## Epic #444: Make Edit a real stage, with the cut at its centre
- [x] #432 Edit stage page: Final Cut hand-off and cuts in one place
- [x] #437 Tick Edit steps on their own (cut_approved waits for #246)
- [x] #433 Cuts for working alone (notes to self; script pane in #434)
- [x] #436 Edit checklist (to-do markers wait for #403)
- [x] #434 Script beside the cut
- [x] #435 Mark chapters as you watch (versions #245, FCP import #390 later)
- [x] #438 Mark a cut as final and compare it with the plan (approval offer waits for #246)
- [x] #439 YouTube chapters from the final cut (publish pack #172 not built yet)
- [x] #443 Frame grab for a shot card or the thumbnail (thumbnail ideas #171 not built: frame downloads instead)
- [x] #440 Transcribe a cut (faster-whisper on the server; guest access not built)
- [x] #441 Compare the script with what was said (text matching; optional AI tidy-up not built)
- [x] #442 Shorts on the cut (by hand; script-marked Shorts wait for #415, carrying to a new version waits for #271)

## Epic #464: Run a video from idea to distribution in FilmColab
- [x] #454 Project documents: brief, research, outline and the rest as notes on the project
- [x] #455 Creative direction and a decision log on each project
- [x] #463 MCP tools for ideas, documents and creative direction
- [x] #453 Ideas bank: keep, rate and rank ideas that are not projects yet
- [x] #461 Import ideas and production folders from Obsidian
- [x] #457 Review and fact-check findings on the script lines, with the verdict
- [x] #458 Blog post and newsletter in the publish pack, with sponsor checks
- [x] #459 Content calendar and a production schedule template
- [x] #456 Quick notes while building and filming
- [x] #460 An optional Build stage for maker videos
- [x] #462 Download a project as a folder of markdown notes
## Epic #451: Slides for a video, exported to Keynote
- [x] #445 Slides in a project: slide markdown and a Slides view
- [x] #448 Download the slides as a Keynote file
- [x] #447 Slide styles: save your transitions and builds once
- [x] #446 Start the slides from the script
- [x] #449 Show slide cues in the teleprompter, shoot list and Final Cut companion
- [x] #450 Read and write a project's slides over MCP

- [ ] #450 Read and write a project's slides over MCP

## Epic #56: Card order and positions
- [x] #59 Card positions are scene-scoped on every write (delete, reorder, insert, move, update)
- [ ] #59 item 6: card limit counts against the owner's plan, not the editor's (left for the collaborator work)

## Epic #510: Loose ends from 2025
- [x] #22 Shot colours: eight pastels from the card menu or Edit shot
- [x] #16 Shot length worked out from the words, with an optional length set by hand
- [x] #27 Notes tab kept in the script as `// Notes` lines

## Epic #584: Live editing, see who is here and type together
- [x] #585 Know who is in a project, on which device (server presence list)
- [x] #586 Show who's here as circles in the top bar
- [x] #587 Show other people's carets and selections in the script
- [x] #588 Server orders script edits from several devices
- [x] #589 Editor sends and applies script edits as they are typed
- [x] #590 Save the merged script and catch up after reconnecting

## Epic #618: Sort, trim and assemble footage from the script
- [x] #605 Read a whole Final Cut event in the background, remembered per clip
- [x] #606 Match every clip to the whole script
- [x] #607 Footage tab: clips by scene, Unsorted, file by hand
- [ ] #608 Write scenes back to Final Cut as keywords (written; check in Final Cut that clips are updated, not copied)
- [x] #609 Keepers, false starts, repeats and silence
- [ ] #610 Favourite and Rejected ranges to Final Cut, totals against the plan (written; check in Final Cut)
- [ ] #611 Find angles of the same moment (written, with sound tightening and angle names; check a three camera shoot in Final Cut; whether Insta360 clips arrive reframed is still open)
- [ ] #612 Tag angles and build the multicam clip (written; check the Multicam drag in Final Cut)
- [ ] #613 Rough cut project in script order (written, multicam clips where angles are grouped; check in Final Cut)
- [ ] #614 Check a timeline already started (written; check dropping a project in Final Cut)
- [x] #615 Footage coverage on the Edit page
- [ ] #616 Silent B-roll by filming time (written; check on a real shoot that camera and server clocks agree)
- [x] #617 Spoken slate

## Epic #674: Match shot footage to the plan with clip names and AI
- [ ] #675 File clips whose name holds a shot number (written; check in Final Cut)
- [ ] #676 Match clips to scenes by what they're about, with your own AI (written; needs a live try with a key)
- [ ] #677 One-line clip summary, sent to Final Cut as a note (written; check the note arrives in Final Cut)
- [ ] #678 Describe silent B-roll from a few frames (written; try in Final Cut with a key, and without one)
- [ ] #679 Pick the best take by delivery (written; try in Final Cut with a key)
- [ ] #680 Draft a story outline and a rough cut from unscripted footage (written; try on Open Duck Episode 5 in Final Cut)
- [ ] #705 Find gaps in the footage and turn them into pickup shots (written; try in Final Cut with a key)
- [ ] #706 Lay B-roll over the lines it illustrates in a story-order rough cut (written; check the drag in Final Cut)
- [ ] #707 Refine a rough cut: tighten, fit the target length, add chapters (written; try the drag in Final Cut)

## AI coach (epic #636)

- [x] #158 Keys encrypted on the account (envelope encryption, master key outside the database)
- [x] #159 AI gateway (Anthropic, OpenAI, Gemini, OpenRouter; monthly limit; usage record)
- [x] #160 AI settings on the Profile page (keys, models, limit, usage)
- [x] #624 Connect OpenRouter (written; not yet tried against OpenRouter itself)
- [x] #625 AI choices saved on the account
- [x] #626 Review my script
- [x] #627 Rubric and channel rules (My rules box on the channel profile, notes name their rule, What Stanley looks for, learnings as evidence; the rubric itself is fixed)
- [ ] #628 Suggest a fix, another fix
- [ ] #629 Ask the coach
- [ ] #630 Tips at each stage
- [ ] #631 Review the cut
- [ ] #632 Learn from published videos
- [ ] #633 Privacy: a project that never uses AI, consent before a collaborator's review
- [ ] #634 Custom endpoint for self-hosted models
- [ ] #635 Prompt test set
