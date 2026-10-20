// Loads a Jinja page template and its static scripts into a jsdom window.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');

function renderTemplate(templateName, context) {
    const source = fs.readFileSync(path.join(ROOT, 'app', 'templates', templateName), 'utf8');
    return source.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => String(context[key] ?? ''));
}

function readStaticScript(name) {
    return fs.readFileSync(path.join(ROOT, 'app', 'static', 'js', name), 'utf8');
}

// Builds a window from the template, applies `stubs` as globals and calls `setup(window)`,
// then runs each script
// as a classic <script> so top-level let/const stay reachable through window.eval.
// Scripts run after the document has loaded, so page bootstrap listeners do not fire.
async function loadPage({ template, context = {}, scripts, stubs = {}, setup = () => {}, url = 'http://localhost/' }) {
    const dom = new JSDOM(renderTemplate(template, context), {
        url,
        runScripts: 'dangerously',
        // Script errors are rethrown below, so jsdom need not print them too
        virtualConsole: new VirtualConsole().sendTo(console, { omitJSDOMErrors: true }),
    });
    const { window } = dom;
    await new Promise((resolve) => window.addEventListener('load', resolve));
    Object.assign(window, stubs);
    setup(window);
    const errors = [];
    window.addEventListener('error', (event) => errors.push(event.error));
    for (const script of scripts) {
        const element = window.document.createElement('script');
        element.textContent = readStaticScript(script);
        window.document.body.appendChild(element);
    }
    if (errors.length) {
        throw errors[0];
    }
    return window;
}

module.exports = { loadPage, renderTemplate, readStaticScript };
