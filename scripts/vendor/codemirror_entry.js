// The parts of CodeMirror 6 the script editor uses, bundled into
// app/static/vendor/codemirror.js as one file with a global `CM`
// (see app/static/vendor/README.md for how to rebuild it).
export {
    EditorState, EditorSelection, ChangeSet, StateField, StateEffect, Compartment, Prec, RangeSetBuilder, Transaction, Annotation,
} from '@codemirror/state';
export {
    EditorView, Decoration, WidgetType, ViewPlugin, keymap, drawSelection, placeholder,
} from '@codemirror/view';
export { defaultKeymap, indentWithTab } from '@codemirror/commands';
