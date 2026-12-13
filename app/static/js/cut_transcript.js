// A cut's transcript (issue #440) in the cut page's side column: every word
// said, highlighted as the cut plays. Click a word to play from it, search
// inside the cut, and download SRT or VTT captions with the real timings.
// Owners and editors start the transcript; it runs on the server in the
// background, so the pane shows progress until it is ready.

const TRANSCRIPT_POLL_MS = 3000;

function cutTranscriptApi(cutId) {
    return {
        get: () => apiRequest(`/api/cuts/${cutId}/transcript`),
        start: () => apiRequest(`/api/cuts/${cutId}/transcript`, { method: 'POST' }),
        captionsUrl: (kind) => `/api/cuts/${cutId}/transcript.${kind}`,
    };
}

function normaliseWord(text) {
    return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');
}

// Index of the first word of each place the phrase is said
function findPhrase(words, query) {
    const wanted = String(query || '').split(/\s+/).map(normaliseWord).filter(Boolean);
    if (!wanted.length) return [];
    const said = words.map(word => normaliseWord(word.word));
    const found = [];
    for (let i = 0; i + wanted.length <= said.length; i++) {
        const last = wanted.length - 1;
        const matches = wanted.every((part, j) => (j === last ? said[i + j].startsWith(part) : said[i + j] === part));
        if (matches) found.push(i);
    }
    return found;
}

// The word being said at a time, or the last one before it
function wordAt(words, seconds) {
    let found = -1;
    for (let i = 0; i < words.length && words[i].start <= seconds; i++) found = i;
    return found;
}

function createCutTranscript(container, player, api, { canEdit = false, cutTitle = 'Cut', onCompare = null } = {}) {
    let transcript = null;
    let pollTimer = null;
    let wordEls = [];
    let current = -1;
    let matches = [];
    let matchIndex = -1;
    let query = '';

    const fps = () => Number(player.fps) || 25;

    function stopPolling() {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
    }

    function message(text, action = null) {
        const box = document.createElement('div');
        box.className = 'cut-transcript-state';
        box.setAttribute('role', 'status');
        const line = document.createElement('p');
        line.textContent = text;
        box.append(line);
        if (action) box.append(action);
        container.replaceChildren(box);
    }

    function startButton(label) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-light';
        button.textContent = label;
        button.addEventListener('click', start);
        return button;
    }

    function render() {
        stopPolling();
        wordEls = [];
        const t = transcript;
        if (!t) return;
        if (t.status === 'queued' || t.status === 'running') {
            message(t.status === 'queued' ? 'Waiting to transcribe…' : `Transcribing… ${t.progress}%`);
            pollTimer = setTimeout(() => load().catch(() => {}), TRANSCRIPT_POLL_MS);
            return;
        }
        if (t.status === 'failed') {
            message(t.error || "Couldn't transcribe this cut.", canEdit && t.available ? startButton('Try again') : null);
            return;
        }
        if (t.status !== 'ready') {
            if (!t.available) message('Transcription is turned off on this server.');
            else if (canEdit) message('No transcript yet. FilmColab can write down every word with its time, in the background.', startButton('Transcribe this cut'));
            else message('No transcript yet.');
            return;
        }
        renderWords();
    }

    function renderWords() {
        const words = transcript.words;
        container.innerHTML = `
            <div class="cut-transcript-tools">
                <label class="visually-hidden" for="cut-transcript-search">Search the transcript</label>
                <input type="search" class="form-control" id="cut-transcript-search" placeholder="Search what was said" autocomplete="off">
                <span class="cut-transcript-count" role="status"></span>
            </div>
            <div class="cut-transcript-words" tabindex="0" aria-label="Transcript, following the cut"></div>
            <div class="cut-transcript-actions">
                <button type="button" class="btn btn-light" data-captions="srt"><i class="bi bi-download" aria-hidden="true"></i> SRT</button>
                <button type="button" class="btn btn-light" data-captions="vtt"><i class="bi bi-download" aria-hidden="true"></i> VTT</button>
            </div>`;
        const area = container.querySelector('.cut-transcript-words');
        if (!words.length) {
            area.textContent = 'No speech was heard in this cut.';
        }
        wordEls = words.map((word, index) => {
            const span = document.createElement('span');
            span.className = 'cut-word';
            span.dataset.index = index;
            span.textContent = word.word;
            area.append(span, ' ');
            return span;
        });
        area.addEventListener('click', (event) => {
            const span = event.target.closest('.cut-word');
            if (span) seekToWord(Number(span.dataset.index));
        });
        const search = container.querySelector('#cut-transcript-search');
        search.value = query;
        search.addEventListener('input', () => setQuery(search.value));
        search.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                nextMatch(event.shiftKey ? -1 : 1);
            }
        });
        for (const button of container.querySelectorAll('[data-captions]')) {
            button.addEventListener('click', () => downloadCaptions(button.dataset.captions));
        }
        if (onCompare && words.length) {
            // The script against what was said (issue #441)
            const compare = document.createElement('button');
            compare.type = 'button';
            compare.className = 'btn btn-light cut-transcript-compare';
            compare.textContent = 'Compare with the script';
            compare.addEventListener('click', () => onCompare());
            container.querySelector('.cut-transcript-actions').prepend(compare);
        }
        if (canEdit) {
            const again = document.createElement('button');
            again.type = 'button';
            again.className = 'btn btn-link cut-transcript-again';
            again.textContent = 'Transcribe again';
            again.addEventListener('click', start);
            container.querySelector('.cut-transcript-actions').append(again);
        }
        current = -1;
        setQuery(query);
        follow(player.frame);
    }

    function seekToWord(index) {
        const word = transcript.words[index];
        if (!word) return;
        player.seekToFrame(Math.round(word.start * fps()));
    }

    function setQuery(text) {
        query = text;
        for (const index of matches) wordEls[index]?.classList.remove('is-match');
        matches = findPhrase(transcript.words, text);
        const length = text.trim() ? text.trim().split(/\s+/).length : 0;
        for (const start of matches) {
            for (let j = 0; j < length; j++) wordEls[start + j]?.classList.add('is-match');
        }
        matchIndex = -1;
        const count = container.querySelector('.cut-transcript-count');
        if (count) count.textContent = text.trim() ? (matches.length === 1 ? '1 place' : `${matches.length} places`) : '';
        return matches;
    }

    function nextMatch(step = 1) {
        if (!matches.length) return null;
        matchIndex = (matchIndex + step + matches.length) % matches.length;
        seekToWord(matches[matchIndex]);
        return matches[matchIndex];
    }

    function follow(frame) {
        if (!transcript || transcript.status !== 'ready' || !wordEls.length) return;
        const index = wordAt(transcript.words, frame / fps());
        if (index === current) return;
        wordEls[current]?.classList.remove('is-current');
        current = index;
        const el = wordEls[current];
        if (!el) return;
        el.classList.add('is-current');
        const area = container.querySelector('.cut-transcript-words');
        if (!container.hidden && area && (el.offsetTop < area.scrollTop || el.offsetTop > area.scrollTop + area.clientHeight - 40)) {
            if (typeof area.scrollTo === 'function') area.scrollTo({ top: Math.max(0, el.offsetTop - 40) });
        }
    }

    async function downloadCaptions(kind) {
        try {
            const response = await fetch(api.captionsUrl(kind), { headers: { Authorization: `Bearer ${getAuthToken() || ''}` } });
            if (!response.ok) throw new Error('Try again.');
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = `${cutTitle}.${kind}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
        } catch (error) {
            showFlashMessage(`Couldn't download the captions. ${error.message}`, 'danger');
        }
    }

    async function load() {
        transcript = await api.get();
        render();
        return transcript;
    }

    async function start() {
        try {
            transcript = await api.start();
            render();
        } catch (error) {
            showFlashMessage(`Couldn't start the transcript. ${error.message}`, 'danger');
        }
    }

    player.on('frame', follow);
    return {
        load, start, follow, setQuery, nextMatch, stop: stopPolling,
        get transcript() { return transcript; },
        get current() { return current; },
    };
}
