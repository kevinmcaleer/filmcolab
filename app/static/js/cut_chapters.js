// The project's scenes as chapters on a cut (issue #250).
//
//   const chapters = createCutChapters(container, player, api, { canEdit });
//   await chapters.load();
//
// Each scene is a coloured segment on the scrub bar and a row in the Scenes
// list. Until someone places it, a scene starts where the storyboard's planned
// durations put it. Owners and editors press "Start here" to start a scene at
// the playhead, and "Reset" to go back to the estimate. [ and ] jump to the
// previous and next scene.
//
// Mark chapters (issue #435): the cut plays from the start and names the next
// scene; S (or "Start here" in the bar) starts that scene at the playhead and
// moves on, Backspace undoes the last one, Esc stops. Every scene can be
// placed in one play-through without the mouse.

// The chapter that holds a frame, or null
function chapterAt(chapters, frame) {
    return chapters.find((chapter) => frame >= chapter.start_frame && frame <= chapter.end_frame) || null;
}

// The start of the next chapter after `frame`, or null at the last one
function nextChapterStart(chapters, frame) {
    const next = chapters.find((chapter) => chapter.start_frame > frame);
    return next ? next.start_frame : null;
}

// The start of the chapter before `frame`. Inside a chapter, a moment past its
// start goes to its own start first, the way a music player's back button does.
function previousChapterStart(chapters, frame, slack = 0) {
    const starts = chapters.map((chapter) => chapter.start_frame).filter((start) => start < frame - slack);
    return starts.length ? starts[starts.length - 1] : null;
}

function buildChaptersDom(container) {
    container.classList.add('cut-chapters');
    container.innerHTML = `
        <div class="cut-chapters-head">
            <h2 class="cut-chapters-title">Scenes <span class="cut-chapters-count"></span></h2>
            <button type="button" class="btn btn-light cut-chapters-mark" hidden>Mark chapters</button>
        </div>
        <div class="cut-chapters-marking" role="status" hidden>
            <p class="cut-chapters-next"></p>
            <div class="cut-chapters-marking-actions">
                <button type="button" class="btn btn-light" data-mark="place">Start here (S)</button>
                <button type="button" class="btn btn-light" data-mark="undo">Undo</button>
                <button type="button" class="btn btn-light" data-mark="stop">Done</button>
            </div>
        </div>
        <p class="cut-chapters-empty" hidden>This project has no scenes yet. Add scenes on the storyboard and they show here.</p>
        <p class="cut-chapters-hint" hidden>Scene starts are estimated from the storyboard. Go to where a scene starts and press Start here.</p>
        <ol class="cut-chapters-list" aria-label="Scenes"></ol>`;
    return {
        count: container.querySelector('.cut-chapters-count'),
        empty: container.querySelector('.cut-chapters-empty'),
        hint: container.querySelector('.cut-chapters-hint'),
        list: container.querySelector('.cut-chapters-list'),
        mark: container.querySelector('.cut-chapters-mark'),
        marking: container.querySelector('.cut-chapters-marking'),
        next: container.querySelector('.cut-chapters-next'),
    };
}

// What the marking bar says: the next scene to place, or that all are placed
function markingText(marking, chapters) {
    if (marking.index >= marking.order.length) return 'Every scene has its start. Press Done, or Backspace to undo the last one.';
    const scene = chapters.find((chapter) => chapter.card_id === marking.order[marking.index]);
    const step = `${marking.index + 1} of ${marking.order.length}`;
    return `Next: ${scene ? scene.title : 'scene'} (${step}). Press S where it starts.`;
}

function createCutChapters(container, player, api, { canEdit = false, keyTarget = document, onChange = null } = {}) {
    const els = buildChaptersDom(container);
    let chapters = [];
    let current = null;
    let marking = null; // { order: card ids in scene order, index, history: [{ cardId, placed, start }] }

    function set(next) {
        chapters = [...next].sort((a, b) => a.start_frame - b.start_frame);
        render();
        if (onChange) onChange(chapters);
    }

    function render() {
        els.count.textContent = chapters.length ? `(${chapters.length})` : '';
        els.empty.hidden = chapters.length > 0;
        els.hint.hidden = !canEdit || Boolean(marking) || !chapters.some((chapter) => !chapter.placed);
        els.mark.hidden = !canEdit || chapters.length === 0 || Boolean(marking);
        els.marking.hidden = !marking;
        if (marking) els.next.textContent = markingText(marking, chapters);
        els.list.replaceChildren(...chapters.map(chapterItem));
        renderBand();
        current = null;
        highlight(player.frame);
    }

    function chapterItem(chapter) {
        const item = document.createElement('li');
        item.className = `cut-chapter scene-colour-${chapter.colour}`;
        item.dataset.cardId = chapter.card_id;

        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'cut-chapter-go';
        go.setAttribute('aria-label', `Go to ${chapter.title}, ${player.timecode(chapter.start_frame)}`);
        const swatch = document.createElement('span');
        swatch.className = 'cut-chapter-swatch';
        swatch.setAttribute('aria-hidden', 'true');
        const title = document.createElement('span');
        title.className = 'cut-chapter-name';
        title.textContent = chapter.title;
        const time = document.createElement('span');
        time.className = 'cut-chapter-time';
        time.textContent = player.timecode(chapter.start_frame);
        go.append(swatch, title, time);
        if (!chapter.placed) {
            const estimate = document.createElement('span');
            estimate.className = 'cut-chapter-estimate';
            estimate.textContent = 'Estimated';
            go.append(estimate);
        }
        go.addEventListener('click', () => {
            player.pause();
            player.seekToFrame(chapter.start_frame);
        });
        item.append(go);

        if (canEdit) {
            const actions = document.createElement('span');
            actions.className = 'cut-chapter-actions';
            const place = document.createElement('button');
            place.type = 'button';
            place.className = 'btn btn-link cut-chapter-place';
            place.textContent = 'Start here';
            place.title = `Start ${chapter.title} at the playhead`;
            place.addEventListener('click', () => placeAtPlayhead(chapter));
            actions.append(place);
            if (chapter.placed) {
                const reset = document.createElement('button');
                reset.type = 'button';
                reset.className = 'btn btn-link cut-chapter-reset';
                reset.textContent = 'Reset';
                reset.title = 'Go back to the estimate from the storyboard';
                reset.addEventListener('click', () => resetChapter(chapter));
                actions.append(reset);
            }
            item.append(actions);
        }
        return item;
    }

    function renderBand() {
        const total = Math.max(1, player.lastFrame() + 1);
        player.scrubChapters.replaceChildren(...chapters.map((chapter) => {
            const segment = document.createElement('span');
            segment.className = `player-chapter scene-colour-${chapter.colour}`;
            segment.dataset.cardId = chapter.card_id;
            segment.style.left = `${(chapter.start_frame / total) * 100}%`;
            segment.style.width = `${((chapter.end_frame - chapter.start_frame + 1) / total) * 100}%`;
            return segment;
        }));
    }

    function highlight(frame) {
        const chapter = chapterAt(chapters, frame);
        const id = chapter ? String(chapter.card_id) : null;
        if (id === current) return;
        current = id;
        for (const item of els.list.children) {
            const on = item.dataset.cardId === id;
            item.classList.toggle('is-current', on);
            if (on) item.setAttribute('aria-current', 'true');
            else item.removeAttribute('aria-current');
        }
        for (const segment of player.scrubChapters.children) {
            segment.classList.toggle('is-current', segment.dataset.cardId === id);
        }
    }

    async function load() {
        set(await api.list());
        return chapters;
    }

    async function placeAtPlayhead(chapter) {
        if (player.playing) player.pause();
        try {
            set(await api.place(chapter.card_id, player.frame));
        } catch (error) {
            showFlashMessage(`Couldn't move the scene. ${error.message}`, 'danger');
        }
    }

    async function resetChapter(chapter) {
        try {
            set(await api.reset(chapter.card_id));
        } catch (error) {
            showFlashMessage(`Couldn't reset the scene. ${error.message}`, 'danger');
        }
    }

    // --- Mark chapters (issue #435) ---------------------------------------------

    function startMarking() {
        if (!canEdit || !chapters.length) return;
        marking = { order: chapters.map((chapter) => chapter.card_id), index: 0, history: [] };
        render();
        player.seekToFrame(0);
        player.play();
    }

    function stopMarking() {
        marking = null;
        render();
    }

    async function markNext() {
        if (!marking || marking.index >= marking.order.length) return;
        const cardId = marking.order[marking.index];
        const before = chapters.find((chapter) => chapter.card_id === cardId);
        try {
            const placed = await api.place(cardId, player.frame);
            marking.history.push({ cardId, placed: Boolean(before?.placed), start: before?.start_frame });
            marking.index += 1;
            set(placed);
        } catch (error) {
            showFlashMessage(`Couldn't start the scene here. ${error.message}`, 'danger');
        }
    }

    async function undoMark() {
        const last = marking?.history.pop();
        if (!last) return;
        try {
            const restored = last.placed ? await api.place(last.cardId, last.start) : await api.reset(last.cardId);
            marking.index -= 1;
            set(restored);
        } catch (error) {
            marking.history.push(last);
            showFlashMessage(`Couldn't undo. ${error.message}`, 'danger');
        }
    }

    els.mark.addEventListener('click', startMarking);
    els.marking.addEventListener('click', (event) => {
        const action = event.target.closest('[data-mark]')?.dataset.mark;
        if (action === 'place') markNext();
        if (action === 'undo') undoMark();
        if (action === 'stop') stopMarking();
    });

    function jump(direction) {
        const frame = player.frame;
        const target = direction > 0
            ? nextChapterStart(chapters, frame)
            : previousChapterStart(chapters, frame, player.playing ? Math.round(player.fps) : 0);
        if (target === null) return;
        player.seekToFrame(target);
    }

    function onKey(event) {
        if (event.metaKey || event.ctrlKey || event.altKey || !container.isConnected) return;
        const target = event.target;
        if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (event.key === '[' || event.key === ']') {
            event.preventDefault();
            jump(event.key === ']' ? 1 : -1);
        } else if (marking && (event.key === 's' || event.key === 'S')) {
            event.preventDefault();
            markNext();
        } else if (marking && event.key === 'Backspace') {
            event.preventDefault();
            undoMark();
        } else if (marking && event.key === 'Escape') {
            stopMarking();
        }
    }

    keyTarget.addEventListener('keydown', onKey);
    player.on('frame', highlight);
    player.setFrameLabel((frame) => chapterAt(chapters, frame)?.title || '');

    return {
        load,
        jump,
        placeAtPlayhead,
        resetChapter,
        startMarking,
        stopMarking,
        markNext,
        undoMark,
        get marking() { return marking; },
        sceneAt: (frame) => chapterAt(chapters, frame)?.title || '',
        get chapters() { return chapters; },
        destroy() { keyTarget.removeEventListener('keydown', onKey); },
    };
}
