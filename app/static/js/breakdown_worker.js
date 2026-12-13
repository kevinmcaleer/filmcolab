// Runs the script scanner off the main thread (issue 356). The page sends
// { ask, markdown, characters } and gets { ask, candidates } or { ask, error } back.
importScripts('/static/vendor/compromise-two.js', '/static/js/breakdown_scan.js');

self.onmessage = (event) => {
    const { ask, markdown, characters } = event.data;
    try {
        self.postMessage({ ask, candidates: scanScript(self.nlp, markdown, { characters }) });
    } catch (error) {
        self.postMessage({ ask, error: String(error && error.message || error) });
    }
};
