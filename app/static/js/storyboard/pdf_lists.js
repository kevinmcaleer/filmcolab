// ============================================
// Script PDF Pane Management
// ============================================

let scriptPdfBlob = null;
let scriptPdfUrl = null;
// Counts renders, so a slow one that is overtaken does not replace a newer PDF
let scriptRenderSeq = 0;

// The PDF as a screenplay or as two columns, picture beside sound (#367).
// Two-column is the usual read for a YouTube script, so it is that style's
// default; a choice made on a project is remembered for it on this device.
const SCRIPT_LAYOUT_KEY = 'filmcolab.scriptLayout.';

function scriptLayout() {
    let chosen = null;
    try {
        chosen = localStorage.getItem(SCRIPT_LAYOUT_KEY + storyboardId);
    } catch (error) {
        // Storage is off: go by the writing style
    }
    if (chosen === 'av' || chosen === 'screenplay') return chosen;
    return writingStyle() === 'youtube' ? 'av' : 'screenplay';
}

function showScriptLayout() {
    const layout = scriptLayout();
    for (const name of ['screenplay', 'av']) {
        const button = document.getElementById(`script-layout-${name}`);
        if (!button) continue;
        button.classList.toggle('active', name === layout);
        button.setAttribute('aria-pressed', String(name === layout));
    }
}

function setScriptLayout(layout) {
    try {
        localStorage.setItem(SCRIPT_LAYOUT_KEY + storyboardId, layout === 'av' ? 'av' : 'screenplay');
    } catch (error) {
        // Storage is off: the choice lasts until the page is left
    }
    showScriptLayout();
    renderScript();
}

// Render script to PDF. The Render button calls this, and so does opening the
// PDF tab (quiet: an empty script then shows the empty state without a warning).
async function renderScript({ quiet = false } = {}) {
    const seq = ++scriptRenderSeq;
    const loadingEl = document.getElementById('script-loading');
    const emptyEl = document.getElementById('script-empty');
    const frameEl = document.getElementById('script-pdf-frame');
    const renderBtn = document.getElementById('render-script-btn');
    const downloadBtn = document.getElementById('download-script-btn');

    const layout = scriptLayout();
    showScriptLayout();

    // Show loading state
    loadingEl.hidden = false;
    emptyEl.hidden = true;
    frameEl.hidden = true;
    renderBtn.disabled = true;

    try {
        // Get the markdown from the editor
        const editor = document.getElementById('markdown-editor');
        const markdown = editor ? editor.value : '';

        if (!markdown.trim()) {
            if (!quiet) showFlashMessage('The script is empty. Write something first, then open the PDF.', 'warning');
            loadingEl.hidden = true;
            emptyEl.hidden = false;
            renderBtn.disabled = false;
            return;
        }

        // Call the render API
        const token = getAuthToken();
        const response = await fetch('/api/script/render', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                markdown: markdown,
                title: storyboard?.title || 'Script',
                font_size: 12,
                use_vector: true,
                layout,
                words_per_minute: Math.min(400, Math.max(60, Math.round(Number(storyboard?.words_per_minute) || 150)))
            })
        });

        if (!response.ok) {
            throw new Error(`Render failed with status ${response.status}`);
        }

        // Get the PDF blob
        const blob = await response.blob();
        // The tab was opened again meanwhile: the newer render shows its own PDF
        if (seq !== scriptRenderSeq) return;
        scriptPdfBlob = blob;

        // Create object URL and display in iframe
        if (scriptPdfUrl) URL.revokeObjectURL(scriptPdfUrl);
        scriptPdfUrl = URL.createObjectURL(scriptPdfBlob);
        frameEl.src = scriptPdfUrl;

        // Show the PDF frame
        loadingEl.hidden = true;
        frameEl.hidden = false;
        downloadBtn.disabled = false;

    } catch (error) {
        if (seq !== scriptRenderSeq) return;
        console.error('Failed to render script:', error);
        showFlashMessage("Couldn't render the script. Check your connection and try again.", 'danger');
        loadingEl.hidden = true;
        emptyEl.hidden = false;
    } finally {
        if (seq === scriptRenderSeq) renderBtn.disabled = false;
    }
}

// Download the rendered script PDF
function downloadScript() {
    if (!scriptPdfBlob) {
        showFlashMessage('There is no PDF yet. Render the script first.', 'warning');
        return;
    }

    const url = URL.createObjectURL(scriptPdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${storyboard?.title || 'script'}${scriptLayout() === 'av' ? ' (two-column)' : ''}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// ============================================
// Production Lists Functions
// ============================================

let currentListType = null;

const listTitles = {
    'shots': 'Shot List',
    'callsheet': 'Call Sheet',
    'props': 'Props List',
    'locations': 'Locations',
    'broll': 'B-roll list',
    'screen': 'Screen recordings list',
    'graphics': 'Graphics list',
    'links': 'Parts and links list',
    'breakdown': 'Breakdown',
    'byscene': 'What each scene needs',
    'bring': 'Everything to bring',
};

// The creator lists (issue 327) come first in the YouTube writing style,
// the crew's lists in the Film style
function orderListChoices() {
    const select = document.getElementById('list-type-select');
    const creator = document.getElementById('creator-lists');
    const crew = document.getElementById('crew-lists');
    if (!select || !creator || !crew) return;
    const [first, second] = writingStyle() === 'youtube' ? [creator, crew] : [crew, creator];
    select.append(first, second);
}

// Ticks on a creator list are kept in this browser, per project and list
function listTicksKey(listType) {
    return `filmcolab.listTicks.${storyboardId}.${listType}`;
}

function readListTicks(listType) {
    try {
        return JSON.parse(localStorage.getItem(listTicksKey(listType)) || '{}') || {};
    } catch {
        return {};
    }
}

function wireListTicks(listType, root) {
    const ticks = readListTicks(listType);
    root.querySelectorAll('.creator-list-tick').forEach(box => {
        box.checked = Boolean(ticks[box.dataset.tickKey]);
        box.closest('.creator-list-item')?.classList.toggle('is-done', box.checked);
        box.addEventListener('change', () => {
            const now = readListTicks(listType);
            if (box.checked) now[box.dataset.tickKey] = true;
            else delete now[box.dataset.tickKey];
            localStorage.setItem(listTicksKey(listType), JSON.stringify(now));
            box.closest('.creator-list-item')?.classList.toggle('is-done', box.checked);
        });
    });
}

// The parts and links as plain text, ready for a YouTube description
async function copyPartsAndLinks() {
    try {
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/links?format=text`, {
            headers: { 'Authorization': `Bearer ${getAuthToken()}` }
        });
        if (!response.ok) throw new Error('The server did not send the list');
        await navigator.clipboard.writeText(await response.text());
        showFlashMessage('Parts and links copied. Paste them into the video description.', 'success');
    } catch (error) {
        console.error('Failed to copy parts and links:', error);
        showFlashMessage("Couldn't copy the parts and links. Check your connection and try again.", 'danger');
    }
}

// A list that is showing follows the script: reload it shortly after the script is saved
let listRefreshTimer = null;
function refreshOpenList() {
    if (!currentListType || document.getElementById('lists-pane')?.hidden) return;
    clearTimeout(listRefreshTimer);
    listRefreshTimer = setTimeout(() => loadSelectedList({ quiet: true }), 800);
}


// The Breakdown list's code (issue #359) is fetched when the list is first
// chosen, so the project page does not pay for it on every visit
const BREAKDOWN_SCRIPTS = ['breakdown_words.js', 'breakdown_names.js', 'breakdown_scan.js', 'breakdown.js', 'breakdown_panel.js'];
let breakdownScriptsLoading = null;
function loadBreakdownScripts() {
    if (typeof loadBreakdown === 'function') return Promise.resolve();
    if (!breakdownScriptsLoading) {
        const version = document.querySelector('#list-type-select option[value="breakdown"]')?.dataset.version || '';
        breakdownScriptsLoading = BREAKDOWN_SCRIPTS.reduce((before, name) => before.then(() => new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/${name}?v=${encodeURIComponent(version)}`;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`${name} did not load`));
            document.head.append(script);
        })), Promise.resolve()).catch(error => {
            breakdownScriptsLoading = null; // let the next ask try again
            throw error;
        });
    }
    return breakdownScriptsLoading;
}

async function loadSelectedList({ quiet = false } = {}) {
    const select = document.getElementById('list-type-select');
    // Presenters is the Characters panel under its YouTube name (issue 374):
    // picking it opens that panel and leaves the list that was showing
    if (select.value === 'presenters') {
        select.value = currentListType || '';
        openSidebarTab('characters');
        return;
    }
    const listType = select.value;

    // The breakdown is worked out in the browser (issue #359, breakdown_panel.js)
    if (listType === 'breakdown') {
        currentListType = listType;
        document.getElementById('download-list-btn').disabled = true;
        if (!quiet) {
            document.getElementById('lists-loading').hidden = false;
            document.getElementById('lists-content').innerHTML = '';
        }
        try {
            await loadBreakdownScripts();
        } catch (error) {
            console.error('Failed to load the breakdown:', error);
            document.getElementById('lists-loading').hidden = true;
            document.getElementById('lists-content').innerHTML = `
                <div class="alert alert-danger m-2">
                    <i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Couldn't load the breakdown. Check your connection and try again.
                </div>`;
            return;
        }
        if (currentListType !== listType) return;
        initBreakdownPanel();
        await loadBreakdown({ quiet });
        return;
    }

    if (!listType) {
        document.getElementById('lists-content').innerHTML = `
            <div id="lists-empty" class="text-center my-4 px-3">
                <i class="bi bi-list-ul empty-icon" aria-hidden="true"></i>
                <p class="text-muted mt-2 mb-0 small">Choose a list above</p>
            </div>
        `;
        document.getElementById('download-list-btn').disabled = true;
        currentListType = null;
        return;
    }

    currentListType = listType;
    const loadingEl = document.getElementById('lists-loading');
    const contentEl = document.getElementById('lists-content');
    const downloadBtn = document.getElementById('download-list-btn');

    if (!quiet) {
        loadingEl.hidden = false;
        contentEl.innerHTML = '';
        downloadBtn.disabled = true;
    }

    try {
        const token = getAuthToken();
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/${listType}?format=html`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || "Couldn't load the list. Check your connection and try again.");
        }

        loadingEl.hidden = true;
        const htmlContent = await response.text();
        if (currentListType !== listType) return;
        contentEl.innerHTML = htmlContent;
        wireListTicks(listType, contentEl);
        downloadBtn.disabled = false;

    } catch (error) {
        console.error('Failed to load list:', error);
        loadingEl.hidden = true;
        contentEl.innerHTML = `
            <div class="alert alert-danger m-2">
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i> ${escapeHtml(error.message)}
            </div>
        `;
    }
}

async function downloadCurrentList() {
    if (!currentListType) {
        showFlashMessage('Choose a list first.', 'warning');
        return;
    }

    try {
        const token = getAuthToken();
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/${currentListType}?format=csv`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('The server did not send the file');
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = `${currentListType}.csv`;
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage(`${listTitles[currentListType]} downloaded as a CSV file.`, 'success');
    } catch (error) {
        console.error('Failed to download CSV:', error);
        showFlashMessage(`Couldn't download the list: ${error.message}. Try again.`, 'danger');
    }
}
