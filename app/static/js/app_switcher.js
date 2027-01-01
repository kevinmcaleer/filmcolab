// App switcher: the grid button before the brand lists Kev's other Power Tools.
// The list is shared by every tool and kept in the kevspowertools.com repository.

const APP_SWITCHER_URL = 'https://kevspowertools.com/apps.json';
const APP_SWITCHER_HOME = 'kevspowertools.com';
const APP_SWITCHER_SITES = [APP_SWITCHER_HOME, 'noodleplanner.com', 'filmcolab.net'];
const APP_SWITCHER_CURRENT = 'filmcolab';
const APP_SWITCHER_TIMEOUT_MS = 5000;

// Shown until the shared list arrives, or when it can't be read
const APP_SWITCHER_BUNDLED = [
    { id: 'puddle', name: 'Puddle', url: 'https://puddle.kevspowertools.com/', description: 'Messy data to tidy, in your browser' },
    { id: 'mermaid-factory', name: 'Mermaid Factory', url: 'https://mermaid.kevspowertools.com/', description: 'Mermaid diagrams with a live preview' },
    { id: 'wellyboot-bi', name: 'Wellyboot BI', url: 'https://wellyboot.kevspowertools.com/', description: 'Charts and dashboards from Puddle data', status: 'soon' },
    { id: 'redworks', name: 'Redworks', url: 'https://redworks.kevspowertools.com/', description: 'Map how work gets done' },
    { id: 'tables', name: 'Tables', url: 'https://tables.kevspowertools.com/', description: 'A simple database, viewed your way' },
    { id: 'noodleplanner', name: 'NoodlePlanner', url: 'https://noodleplanner.com/', description: 'Plan it out, step by step' },
    { id: 'filmcolab', name: 'FilmColab', url: 'https://www.filmcolab.net/', description: 'Make films together' },
];

function isOnSite(host, site) {
    return host === site || host.endsWith(`.${site}`);
}

// The host of an https address on one of Kev's sites, or null for anything else
function appSwitcherHost(url) {
    try {
        const { protocol, hostname } = new URL(url);
        return protocol === 'https:' && APP_SWITCHER_SITES.some(site => isOnSite(hostname, site)) ? hostname : null;
    } catch {
        return null;
    }
}

function isSwitcherTool(tool) {
    return Boolean(tool && typeof tool.id === 'string' && typeof tool.name === 'string' && tool.name
        && (tool.id === APP_SWITCHER_CURRENT || appSwitcherHost(tool.url)));
}

// The shared list, or the bundled one when it can't be read. Never rejects.
async function loadSwitcherTools() {
    try {
        const response = await fetch(APP_SWITCHER_URL, {
            credentials: 'omit',
            signal: AbortSignal.timeout(APP_SWITCHER_TIMEOUT_MS),
        });
        const tools = response.ok ? (await response.json()).apps.filter(isSwitcherTool) : [];
        return tools.length ? tools : APP_SWITCHER_BUNDLED;
    } catch {
        return APP_SWITCHER_BUNDLED;
    }
}

function switcherLine(className, text) {
    const line = document.createElement('span');
    line.className = className;
    line.textContent = text;
    return line;
}

function switcherToolRow(tool) {
    const current = tool.id === APP_SWITCHER_CURRENT;
    const soon = tool.status === 'soon' && !current;
    const isLink = !current && !soon;
    const row = document.createElement(isLink ? 'a' : 'span');
    row.className = `app-switcher-tool ${isLink ? 'dropdown-item' : 'dropdown-item-text'}`;
    if (current) row.setAttribute('aria-current', 'true');
    if (isLink) {
        row.href = tool.url;
        if (!isOnSite(appSwitcherHost(tool.url), APP_SWITCHER_HOME)) {
            row.target = '_blank';
            row.rel = 'noopener noreferrer';
        }
    }
    row.append(
        switcherLine('app-switcher-name', tool.name),
        switcherLine('app-switcher-note', soon ? 'Coming soon' : tool.description || ''),
    );
    return row;
}

function renderSwitcherTools(tools) {
    const list = document.getElementById('app-switcher-list');
    // Redrawing the same list would drop the keyboard focus from it
    const key = JSON.stringify(tools);
    if (list.dataset.shown === key) return;
    list.dataset.shown = key;
    list.replaceChildren(...tools.map(switcherToolRow));
}

function initAppSwitcher() {
    const switcher = document.getElementById('app-switcher');
    if (!switcher) return;
    renderSwitcherTools(APP_SWITCHER_BUNDLED);
    switcher.addEventListener('show.bs.dropdown', async () => renderSwitcherTools(await loadSwitcherTools()));
}

initAppSwitcher();
