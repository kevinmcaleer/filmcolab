// Loads a Jinja page template and its static scripts into a jsdom window.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');

const BLOCK = /\{% block (\w+) %\}([\s\S]*?)\{% endblock %\}/g;

// A minimal Jinja stand-in: fills child blocks into an {% extends %} parent,
// inlines {% include %} files, substitutes {{ name }} from `context` and drops every other tag.
function renderTemplate(templateName, context) {
    let source = fs.readFileSync(path.join(ROOT, 'app', 'templates', templateName), 'utf8');
    const parent = source.match(/\{% extends "([^"]+)" %\}/);
    if (parent) {
        const blocks = Object.fromEntries([...source.matchAll(BLOCK)].map(([, name, body]) => [name, body]));
        source = fs.readFileSync(path.join(ROOT, 'app', 'templates', parent[1]), 'utf8')
            .replace(BLOCK, (_, name, body) => blocks[name] ?? body);
    }
    // Includes inside included files too
    const INCLUDE = /\{% include "([^"]+)" %\}/g;
    while (INCLUDE.test(source)) {
        source = source.replace(INCLUDE, (_, name) => fs.readFileSync(path.join(ROOT, 'app', 'templates', name), 'utf8'));
    }
    return source
        .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => String(context[key] ?? ''))
        .replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, '');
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

// A stand-in for Bootstrap's modal: show and hide happen at once and fire the
// events the page listens for.
function fakeBootstrap(window) {
    const instances = new Map();
    const instanceFor = (element) => {
        if (!instances.has(element)) {
            instances.set(element, {
                show() {
                    element.classList.add('show');
                    element.dispatchEvent(new window.Event('shown.bs.modal'));
                },
                hide() {
                    element.classList.remove('show');
                    element.dispatchEvent(new window.Event('hidden.bs.modal'));
                },
            });
        }
        return instances.get(element);
    };
    window.document.addEventListener('click', (event) => {
        const dismiss = event.target.closest('[data-bs-dismiss="modal"]');
        if (dismiss) instanceFor(dismiss.closest('.modal')).hide();
    });
    return {
        Modal: {
            getOrCreateInstance: instanceFor,
            getInstance: (element) => instances.get(element) || null,
        },
    };
}

// Lets promise chains and zero-delay timers run
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

module.exports = { loadPage, renderTemplate, readStaticScript, fakeBootstrap, settle };
