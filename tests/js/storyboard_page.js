// Loads storyboard_detail.html with its script against an in-memory card API.
const { loadPage } = require('./helpers');

const STORYBOARD_ID = 7;

// A cut-down /api/placeholders/options: one control of each type
const PLACEHOLDER_OPTIONS = {
    groups: [
        { group: 'Framing', fields: [{ name: 'framing', label: 'Framing', type: 'select', options: [['wide', 'Wide'], ['medium', 'Medium']] }] },
        { group: 'People', fields: [{ name: 'people', label: 'People', type: 'number', min: 0, max: 4 }] },
        { group: 'Background', fields: [{ name: 'sky', label: 'Sky', type: 'toggle' }] },
        { group: 'Label', fields: [{ name: 'label', label: 'Text overlay', type: 'text', maxlength: 60 }] },
    ],
};

// Just enough of the cards API for the editor sync: create, update, delete,
// hierarchy, and the stored script (saved as typed, cards synced from it)
class FakeCardApi {
    constructor() {
        this.script = null;
        this.parse = null; // the page's parseMarkdownToScenes, set once it loads
        this.cards = [];
        this.nextId = 1;
        this.requests = [];
        this.placeholderOptions = PLACEHOLDER_OPTIONS;
        this.placeholderDefaults = { framing: 'medium', people: 1, sky: false, label: null };
    }

    hierarchy() {
        const scenes = this.cards.filter(c => c.card_type === 'scene');
        return {
            scenes: scenes.map(scene => ({
                ...scene,
                shots: this.cards.filter(c => c.parent_card_id === scene.id),
            })),
        };
    }

    // As write_script on the server: scene N updates scene N, shot M shot M
    writeScript(markdown) {
        this.script = markdown;
        const parsed = [];
        for (const card of this.parse(markdown).cards) {
            if (card.type === 'scene' || parsed.length === 0) parsed.push({ scene: card.type === 'scene' ? card : { title: 'Untitled Scene', content: '' }, shots: [] });
            if (card.type === 'shot') parsed[parsed.length - 1].shots.push(card);
        }
        const existing = this.hierarchy().scenes;
        const kept = [];
        parsed.forEach((entry, i) => {
            const fields = { title: entry.scene.title, markdown_content: entry.scene.content || '' };
            let scene = existing[i] ? this.cards.find(c => c.id === existing[i].id) : null;
            if (scene) Object.assign(scene, fields);
            else { scene = { id: this.nextId++, card_type: 'scene', parent_card_id: null, ...fields }; this.cards.push(scene); }
            kept.push(scene);
            const oldShots = existing[i] ? existing[i].shots : [];
            entry.shots.forEach((shot, j) => {
                const shotFields = { title: shot.title, markdown_content: shot.content || '', camera_direction: shot.cameraDirection || null, duration: shot.duration || null };
                let card = oldShots[j] ? this.cards.find(c => c.id === oldShots[j].id) : null;
                if (card) Object.assign(card, shotFields);
                else { card = { id: this.nextId++, card_type: 'shot', parent_card_id: scene.id, ...shotFields }; this.cards.push(card); }
                kept.push(card);
            });
        });
        const keptIds = new Set(kept.map(c => c.id));
        this.cards = this.cards.filter(c => keptIds.has(c.id));
        return { scenes: parsed.length };
    }

    async request(endpoint, options = {}) {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        this.requests.push({ method, endpoint, body });
        if (endpoint === `/api/script/storyboards/${STORYBOARD_ID}/markdown`) {
            if (method === 'PUT') return this.writeScript(body.markdown);
            return { markdown: this.script ?? '' };
        }
        const base = `/api/storyboards/${STORYBOARD_ID}/cards`;
        if (endpoint === `${base}/hierarchy`) return this.hierarchy();
        if (method === 'POST' && endpoint === base) {
            const card = { id: this.nextId++, parent_card_id: null, position: this.cards.length, ...body };
            this.cards.push(card);
            return card;
        }
        const id = Number(endpoint.slice(base.length + 1));
        if (method === 'PUT') {
            Object.assign(this.cards.find(c => c.id === id), body);
            return null;
        }
        if (method === 'DELETE') {
            this.cards = this.cards.filter(c => c.id !== id && c.parent_card_id !== id);
            return null;
        }
        if (endpoint === `/api/storyboards/${STORYBOARD_ID}`) return { id: STORYBOARD_ID, title: 'Test' };
        if (endpoint === '/api/placeholders/options') return this.placeholderOptions;
        if (endpoint.startsWith('/api/placeholders/defaults')) return { ...this.placeholderDefaults };
        return null;
    }
}

class FakeSortable {
    constructor() {}
    destroy() {}
}

async function loadStoryboardPage() {
    const api = new FakeCardApi();
    const window = await loadPage({
        template: 'storyboard_detail.html',
        url: `http://localhost/storyboards/${STORYBOARD_ID}`,
        scripts: ['app.js', 'project_actions.js', 'share_dialog.js', 'sidebar.js', 'thumbnail_editor.js', 'slash_menu.js', 'comment_pins.js', 'script_drafts.js', 'dialogs.js', 'storyboard_sheet.js', 'storyboard_detail.js'],
        // CDN libraries the page expects; the markdown is rendered as plain text here
        stubs: {
            Sortable: FakeSortable,
            marked: { parse: (text) => text },
            DOMPurify: { sanitize: (html) => html },
        },
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    // app.js defines apiRequest; route it to the fake API after it loads
    window.apiRequest = (endpoint, options) => api.request(endpoint, options);
    api.parse = window.parseMarkdownToScenes;
    return { window, api };
}

function setTimelineWidth(window, width) {
    const container = window.document.getElementById('timeline-container');
    Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
}

// Build a script with `count` scenes, each holding one shot
function scriptWithScenes(count, prefix = 'SCENE') {
    return Array.from({ length: count }, (_, i) =>
        `### ${prefix} ${i + 1}\n\n! WIDE SHOT\n\n@KEV\nLine ${i + 1}.\n`
    ).join('\n');
}

module.exports = { loadStoryboardPage, setTimelineWidth, scriptWithScenes, STORYBOARD_ID };
