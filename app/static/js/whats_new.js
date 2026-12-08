// What's new: after an update, a small card names the changes you haven't seen,
// and the footer's "What's new" link opens every release note (app/whatsnew/notes).

const WHATS_NEW_SEEN_KEY = 'filmcolab.whatsNew.seen';
// Loads after first paint, so it never competes with the page itself
const WHATS_NEW_DELAY_MS = 2500;
const WHATS_NEW_CARD_TITLES = 3;

let whatsNewNotes = [];
let whatsNewFresh = [];

// The note ids you've seen, or null on a first visit (or with storage blocked or garbled)
function loadSeenNotes() {
    try {
        const seen = JSON.parse(localStorage.getItem(WHATS_NEW_SEEN_KEY) ?? 'null');
        return Array.isArray(seen) ? new Set(seen.filter(id => typeof id === 'string')) : null;
    } catch {
        return null;
    }
}

// Stores the whole list, so notes removed later drop out of storage too
function saveSeenNotes(ids) {
    try {
        localStorage.setItem(WHATS_NEW_SEEN_KEY, JSON.stringify(ids));
    } catch {
        // Storage blocked: the card shows again next visit
    }
}

// A first visit has nothing new: a list of changes means nothing to someone who never saw the old app
function unseenNoteIds(ids, seen) {
    return seen === null ? [] : ids.filter(id => !seen.has(id));
}

// The notes you haven't seen, newest first. A first visit marks every note seen.
function freshNoteIds(notes) {
    const ids = notes.map(note => note.id);
    const seen = loadSeenNotes();
    if (seen === null && ids.length) saveSeenNotes(ids);
    return unseenNoteIds(ids, seen);
}

function markAllNotesSeen() {
    if (whatsNewNotes.length) saveSeenNotes(whatsNewNotes.map(note => note.id));
}

async function fetchReleaseNotes() {
    const response = await fetch('/api/whats-new');
    if (!response.ok) throw new Error(`What's new failed: ${response.status}`);
    return response.json();
}

function appendSpans(parent, spans) {
    for (const span of spans) {
        const tag = { strong: 'strong', code: 'code' }[span.kind];
        const node = tag ? document.createElement(tag) : document.createTextNode(span.text);
        if (tag) node.textContent = span.text;
        parent.appendChild(node);
    }
}

function renderNoteBlock(block) {
    if (block.kind === 'ul') {
        const list = document.createElement('ul');
        for (const item of block.items) {
            const li = document.createElement('li');
            appendSpans(li, item);
            list.appendChild(li);
        }
        return list;
    }
    const paragraph = document.createElement('p');
    appendSpans(paragraph, block.spans);
    return paragraph;
}

function renderNote(note, isNew) {
    const article = document.createElement('article');
    article.className = 'whats-new-note';
    const heading = document.createElement('h4');
    heading.className = 'h6 mb-1';
    heading.textContent = note.title;
    if (isNew) {
        const badge = document.createElement('span');
        badge.className = 'badge text-bg-primary ms-2';
        badge.textContent = 'New';
        heading.appendChild(badge);
    }
    article.appendChild(heading);
    note.blocks.forEach(block => article.appendChild(renderNoteBlock(block)));
    return article;
}

// Every note, newest day first, with the ones you hadn't seen marked New
function renderWhatsNewList(container, notes, fresh) {
    const isNew = new Set(fresh);
    container.replaceChildren();
    let section = null;
    for (const note of notes) {
        if (section?.dataset.date !== note.date) {
            section = document.createElement('section');
            section.dataset.date = note.date;
            const day = document.createElement('h3');
            day.className = 'whats-new-day';
            day.textContent = note.day;
            section.appendChild(day);
            container.appendChild(section);
        }
        section.appendChild(renderNote(note, isNew.has(note.id)));
    }
    if (!notes.length) container.textContent = 'Nothing new yet.';
}

function removeWhatsNewCard() {
    document.getElementById('whats-new-card')?.remove();
}

function dismissWhatsNewCard() {
    removeWhatsNewCard();
    markAllNotesSeen();
}

// The note after an update: up to three feature names, a way to read more, and a way to put it away
function showWhatsNewCard(notes, fresh) {
    const titles = fresh.map(id => notes.find(note => note.id === id)?.title).filter(Boolean);
    if (!titles.length) return;
    removeWhatsNewCard();
    const card = document.createElement('aside');
    card.id = 'whats-new-card';
    card.className = 'card shadow';
    card.setAttribute('aria-label', "What's new");
    card.innerHTML = `
        <div class="card-body">
            <div class="d-flex align-items-center justify-content-between mb-2">
                <strong><i class="bi bi-stars"></i> New in FilmColab</strong>
                <button type="button" class="btn-close" data-whats-new="dismiss" aria-label="Dismiss"></button>
            </div>
            <ul class="mb-2"></ul>
            <button type="button" class="btn btn-primary" data-whats-new="open">See what's new</button>
        </div>`;
    const list = card.querySelector('ul');
    const more = titles.length - WHATS_NEW_CARD_TITLES;
    for (const title of titles.slice(0, WHATS_NEW_CARD_TITLES).concat(more > 0 ? [`and ${more} more`] : [])) {
        const li = document.createElement('li');
        li.textContent = title;
        list.appendChild(li);
    }
    card.querySelector('[data-whats-new="dismiss"]').addEventListener('click', dismissWhatsNewCard);
    card.querySelector('[data-whats-new="open"]').addEventListener('click', openWhatsNew);
    document.body.appendChild(card);
}

async function openWhatsNew(event) {
    event?.preventDefault();
    const fresh = whatsNewFresh;
    dismissWhatsNewCard();
    whatsNewFresh = [];
    const modal = document.getElementById('whatsNewModal');
    if (!modal) return;
    if (!whatsNewNotes.length) {
        try {
            whatsNewNotes = (await fetchReleaseNotes()).notes;
        } catch {
            whatsNewNotes = [];
        }
        markAllNotesSeen();
    }
    renderWhatsNewList(modal.querySelector('.whats-new-list'), whatsNewNotes, fresh);
    if (window.bootstrap?.Modal) window.bootstrap.Modal.getOrCreateInstance(modal).show();
}

// Loads the notes and, when some are newer than the last you saw, offers the card
async function checkWhatsNew() {
    try {
        const { version, notes } = await fetchReleaseNotes();
        whatsNewNotes = notes;
        const label = document.getElementById('app-build');
        if (label && version) label.textContent = version;
    } catch {
        return;
    }
    whatsNewFresh = freshNoteIds(whatsNewNotes);
    showWhatsNewCard(whatsNewNotes, whatsNewFresh);
}

function initWhatsNew(delay = WHATS_NEW_DELAY_MS) {
    document.getElementById('whats-new-link')?.addEventListener('click', openWhatsNew);
    document.getElementById('whats-new-menu-link')?.addEventListener('click', openWhatsNew);
    setTimeout(checkWhatsNew, delay);
}

document.addEventListener('DOMContentLoaded', () => initWhatsNew());
