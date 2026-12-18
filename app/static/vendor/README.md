# Vendored libraries

Files here are other people's code, served from FilmColab itself so they work
offline and load only when a feature asks for them. Do not edit them.

| File | Library | Version | Licence |
| --- | --- | --- | --- |
| `codemirror.js` | [CodeMirror 6](https://codemirror.net): @codemirror/state, view and commands, the parts in `scripts/vendor/codemirror_entry.js` | state 6.7.6, view 6.44.3, commands 6.11.2 | MIT, see `codemirror-LICENSE` |
| `nspell.js` | [nspell](https://github.com/wooorm/nspell), a Hunspell-compatible spell checker, as the global `nspell` (`scripts/vendor/nspell_entry.js`) | 2.1.5 | MIT, see `nspell-LICENSE` |
| `dictionaries/en-GB.*` | [dictionary-en-gb](https://github.com/wooorm/dictionaries) (SCOWL en_GB-ise word list) | 3.0.0 | see `dictionaries/en-GB-LICENSE` |
| `dictionaries/en-US.*` | [dictionary-en](https://github.com/wooorm/dictionaries) (SCOWL en_US word list) | 4.0.0 | see `dictionaries/en-US-LICENSE` |
| `compromise-two.js` | [compromise](https://github.com/spencermountain/compromise), the `two` build (part-of-speech tagger) | 14.21.0 | MIT, see `compromise-LICENSE` |

To update compromise: `npm install --no-save compromise@<version>`, then copy
`node_modules/compromise/builds/two/compromise-two.cjs` over
`compromise-two.js` and change the version here and in
`app/static/js/breakdown_scan.js`.

To update CodeMirror (the new script editor, `app/static/js/script_editor_cm.js`):
in an empty folder, `npm install @codemirror/state @codemirror/view @codemirror/commands esbuild`,
copy `scripts/vendor/codemirror_entry.js` there, then run
`npx esbuild codemirror_entry.js --bundle --minify --format=iife --global-name=CM --legal-comments=none --outfile=<repo>/app/static/vendor/codemirror.js`
and change the versions here.

To update the spell checker (`app/static/js/spelling_worker.js`), the same
versions Markdown Studio uses: in an empty folder,
`npm install nspell dictionary-en-gb dictionary-en esbuild`, copy
`scripts/vendor/nspell_entry.js` there, run
`npx esbuild nspell_entry.js --bundle --minify --format=iife --legal-comments=none --outfile=<repo>/app/static/vendor/nspell.js`,
then copy each dictionary's `index.aff`, `index.dic` and `license` to
`dictionaries/en-GB.aff`, `en-GB.dic`, `en-GB-LICENSE` (and `en-US.*` from
`dictionary-en`), and change the versions here.
