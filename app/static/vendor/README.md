# Vendored libraries

Files here are other people's code, served from FilmColab itself so they work
offline and load only when a feature asks for them. Do not edit them.

| File | Library | Version | Licence |
| --- | --- | --- | --- |
| `compromise-two.js` | [compromise](https://github.com/spencermountain/compromise), the `two` build (part-of-speech tagger) | 14.21.0 | MIT, see `compromise-LICENSE` |

To update compromise: `npm install --no-save compromise@<version>`, then copy
`node_modules/compromise/builds/two/compromise-two.cjs` over
`compromise-two.js` and change the version here and in
`app/static/js/breakdown_scan.js`.
