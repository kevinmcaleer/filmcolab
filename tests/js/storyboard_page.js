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
        this.window = null; // the page, set once it loads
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

    // As GET .../markdown for a project not saved since #295: built from cards
    scriptFromCards() {
        let out = '// Title: Test\n\n';
        for (const scene of this.hierarchy().scenes) {
            out += `### ${scene.title}\n\n`;
            if (scene.markdown_content) out += `${scene.markdown_content}\n\n`;
            for (const shot of scene.shots) {
                const camera = shot.camera_direction || 'SHOT';
                out += `! ${camera}\n\n`;
                if (shot.title && shot.title.toUpperCase() !== camera.toUpperCase()) out += `## ${shot.title}\n\n`;
                if (shot.markdown_content) out += `${shot.markdown_content}\n\n`;
            }
        }
        return out;
    }

    // As write_script on the server: cards matched by content keep their ids
    writeScript(markdown) {
        const w = this.window;
        this.script = markdown;
        const wanted = w.parsedSceneCards(w.parseMarkdownToScenes(markdown).cards);
        const records = w.recordsInOrder(this.hierarchy().scenes);
        const matches = w.alignCardKeys(records.map(w.recordCardKey), wanted.map(w.parsedCardKey));
        const next = [];
        let scene = null;
        let scenePosition = 0;
        let shotPosition = 0;
        wanted.forEach((card, index) => {
            const old = matches[index] === null ? null : this.cards.find(c => c.id === records[matches[index]].id);
            const fields = card.type === 'scene'
                ? { title: card.title, markdown_content: card.content || '' }
                : { title: card.title, markdown_content: card.content || '', camera_direction: card.cameraDirection || null, duration: card.duration || null };
            const made = { ...(old || { id: this.nextId++ }), ...fields, card_type: card.type };
            if (card.type === 'scene') {
                scene = made;
                Object.assign(made, { parent_card_id: null, position: ++scenePosition });
                shotPosition = 0;
            } else {
                Object.assign(made, { parent_card_id: scene.id, position: ++shotPosition });
            }
            next.push(made);
        });
        this.cards = next;
        return { scenes: next.filter(c => c.card_type === 'scene').length };
    }

    async request(endpoint, options = {}) {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        this.requests.push({ method, endpoint, body });
        if (endpoint === `/api/script/storyboards/${STORYBOARD_ID}/markdown`) {
            if (method === 'PUT') return this.writeScript(body.markdown);
            return { markdown: this.script ?? this.scriptFromCards() };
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
            // The server merges the change into the stored script; rebuilding it will do here
            this.script = null;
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
        scripts: ['app.js', 'project_actions.js', 'share_dialog.js', 'sidebar.js', 'card_pictures.js', 'thumbnail_editor.js', 'shot_kinds.js', 'shot_thumbnails.js', 'script_characters.js', 'script_props.js', 'breakdown_words.js', 'breakdown_names.js', 'breakdown_scan.js', 'breakdown.js', 'breakdown_panel.js', 'slash_menu.js', 'script_next.js', 'script_tags_menu.js', 'script_tags.js', 'comment_pins.js', 'script_drafts.js', 'script_history.js', 'presence.js', 'remote_carets.js', 'script_ot.js', 'script_cards.js', 'script_headings.js', 'script_stats.js', 'script_versions.js', 'dialogs.js', 'script_outline.js', 'shot_type_menu.js', 'storyboard_sheet.js', 'storyboard_detail.js'],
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
    api.window = window;
    return { window, api };
}

// Build a script with `count` scenes, each holding one shot
function scriptWithScenes(count, prefix = 'SCENE') {
    return Array.from({ length: count }, (_, i) =>
        `### ${prefix} ${i + 1}\n\n! WIDE SHOT\n\n@KEV\nLine ${i + 1}.\n`
    ).join('\n');
}

module.exports = { loadStoryboardPage, scriptWithScenes, STORYBOARD_ID };
