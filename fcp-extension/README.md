# FilmColab for Final Cut Pro

A Final Cut Pro workflow extension: a FilmColab panel inside Final Cut
(Window > Extensions > FilmColab) that lists your projects and, for the one
you pick, its scenes and shots with frame thumbnail, length, timeline
position, camera direction and script. Epic #153, issues #148 to #151.

- **Drag into Final Cut** (#150): drag a shot, or a scene's header, onto the
  timeline to insert it as a compound clip with the shot's note, captions,
  header title and marker. Drag the film icon in the header onto a library in
  the sidebar to add the whole project.
- **Follow the playhead** (#151): when the project open in Final Cut is this
  project's FCPXML export (same name, or with Final Cut's number after it),
  the shot under the playhead is highlighted and scrolled into view, and
  clicking a shot or scene moves the playhead to its start. Offsets come from
  the export, so the match drifts if clips are retimed in Final Cut. The panel
  says when it can't follow.
- **Script tab** (#339): the edit companion page's script, notes, timeline and
  comments, hosted in a web view. While following the playhead, Final Cut's
  playhead picks the shot in it and clicking a shot or typing a time there
  moves Final Cut's playhead (times are converted between the export's
  offsets and the companion's shot timeline by `PlayheadMapper`).
- **Teleprompter tab** (#340, #341): the teleprompter page in controller mode,
  in the same remote-control room as a paired phone, and **Pair a phone**,
  which shows a QR code (drawn with Core Image) the phone scans to become the
  mirrored display.

Hosted pages sign in with the panel's API token from `#token=` in their
address. It stays in memory in the page (`app.js`, #338) and never reaches the
server in the URL.

It is a small Mac app (`FilmColab`) that carries the extension
(`FilmColabExtension.appex`). Final Cut finds the extension once the app is in
`/Applications` and has been opened once.

## Layout

| Path | What it is |
| --- | --- |
| `project.yml` | XcodeGen spec; generates `FilmColab.xcodeproj` (not committed) |
| `FilmColab/` | The host app: one window that says how to open the panel |
| `FilmColabExtension/` | The extension: `FilmColabViewController` (the principal class), the SwiftUI panel, keychain storage |
| `FilmColabKit/` | Swift package with the API client, models and formatting; unit tested with `swift test` |

## What you need

- macOS 14.6 or later with Final Cut Pro 10.4.1 or later (11.x is fine).
- Xcode 15 or later.
- [XcodeGen](https://github.com/yonaskolb/XcodeGen): `brew install xcodegen`.
- An Apple developer team for signing. Developer ID is only needed to hand the
  app to other people (#152); your personal team is enough to run it yourself.
- Apple's Workflow Extensions SDK 1.0.3 or later, from
  [Apple's downloads](https://developer.apple.com/download/all/?q=Workflow%20Extensions)
  (you need to be signed in). Open the .dmg and run `WorkflowExtensionsSDK.pkg`:
  it installs `/Library/Developer/SDKs/WorkflowExtensionSDK.sdk`. The
  extension links its `libProExtension.a`, whose `ProExtensionMain` entry point
  answers Final Cut's connection. Without it the panel stays on "Loading…".
  If the SDK is somewhere else, add
  `WORKFLOW_EXTENSION_SDK=/path/to/WorkflowExtensionSDK.sdk` to the
  `xcodebuild` command below.

## Build and try it

```sh
cd fcp-extension
WITH_PRO_EXTENSION=YES DEVELOPMENT_TEAM=ABCDE12345 xcodegen   # your team id, from developer.apple.com > Membership
open FilmColab.xcodeproj
```

`WITH_PRO_EXTENSION=YES` links the SDK (see `pro-extension.yml`). Leave it
out only for a build that won't run in Final Cut, as CI does.

In Xcode, pick the **FilmColab** scheme and Product > Archive, or for a quick
loop build to a folder and copy the app:

```sh
xcodebuild -project FilmColab.xcodeproj -scheme FilmColab -configuration Debug \
  -derivedDataPath build build
rm -rf /Applications/FilmColab.app
cp -R build/Build/Products/Debug/FilmColab.app /Applications/
open /Applications/FilmColab.app          # registers the extension; quit it after
pluginkit -m -i net.filmcolab.FilmColab.FCPExtension   # "+" or nothing = registered
```

Then in Final Cut Pro choose Window > Extensions > FilmColab (restart Final
Cut if it was already open). Log in with your server address (for example
`https://www.filmcolab.net`, or `http://localhost:8000` for a development
server) and an API token made under API tokens on your FilmColab profile page.
The token is kept in your login keychain; Log out in the account menu removes it.

To debug, run the extension, then in Xcode choose Debug > Attach to Process
and pick `FilmColabExtension`.

### If the panel only says "Loading"

Final Cut couldn't start the extension. Look for a `FilmColabExtension-*.ips`
crash report in `~/Library/Logs/DiagnosticReports`:

- A crash in `_extensionContextClass` means the extension wasn't linked with
  the SDK. Install the SDK, run xcodegen again with `WITH_PRO_EXTENSION=YES`
  and rebuild.
- With no crash report, check that the extension target has **Disable Library
  Validation** (it's in `FilmColabExtension.entitlements`) and that the app and
  extension are signed with the same team.

## Tests

```sh
cd fcp-extension/FilmColabKit
swift test
```

The `fcp-extension` GitHub workflow runs these and an unsigned build of the
app on a macOS runner whenever anything in this folder changes. The runner has
no Workflow Extensions SDK, so that build leaves it out: it proves the Swift
compiles and the app packages, not that the panel opens in Final Cut. The Python and
JavaScript jobs in `ci.yml` don't look at this folder.

## How it talks to FilmColab

Every request sends `Authorization: Bearer fc_…`. It uses existing endpoints:

- `GET /api/auth/me` to check the token at log in
- `GET /api/storyboards?page=N&page_size=100` for the project list
- `GET /api/storyboards/{id}/cards/hierarchy` for scenes and shots
- `GET /api/storyboards/{id}/cards/{card_id}/thumbnail` for each frame (PNG)
- `GET /api/export/storyboards/{id}/fcpxml/cards/{card_id}`: FCPXML for one
  scene (its shots) or one shot as a compound clip, for a drag (#147)
- `GET /api/export/storyboards/{id}/fcpxml/project`: the full export as one
  FCPXML document, for dragging the whole project
- `GET /api/export/storyboards/{id}/fcpxml/timeline`: where each card starts
  in the full export, for following the playhead
- `POST /api/storyboards/{id}/teleprompter/pairing`: a phone pairing code and
  its display URL
- the pages `/storyboards/{id}/companion` and `/storyboards/{id}/teleprompter`,
  in web views

Drags offer `com.apple.finalcutpro.xml.v1-11` and the generic
`com.apple.finalcutpro.xml` pasteboard types and fetch the FCPXML only when
Final Cut asks for it on drop. Frames aren't in the dragged FCPXML yet (#142).

Shots with no length set count as 3 seconds in the list, as on the storyboard
page, and in a dragged scene or shot. The full export still uses 5 seconds and
puts each scene in as a card of its own, so following the playhead reads the
export's own offsets from the timeline endpoint rather than the list's.

The panel refreshes when you press Refresh (Command-R) and each time Final Cut
shows it again, and it reopens the project you last looked at.
