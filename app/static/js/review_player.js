// The review player (issue #238): plays a cut's proxy with SMPTE timecode,
// frame stepping, J/K/L shuttle and a filmstrip on the scrub bar.
// The client review page and the editor's cut page both use it.
//
//   const player = createReviewPlayer(container, cut);
//   player.on('frame', (frame) => ...);   // the frame on screen changed
//   player.seekToFrame(120);
//   player.setFrameLabel((frame) => 'Scene 2');  // named on the hover preview
//   player.setScreenClick((event) => true);      // take clicks on the picture
//
// Frames are counted from 0 at the start of the cut; timecode adds the file's
// start timecode, in drop-frame when that timecode is written with ";".

const PLAYER_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SHUTTLE_SPEEDS = [1, 2, 4, 8];

// --- Timecode ----------------------------------------------------------------

// Frames per second as a number, from the cut's fraction
function cutFps(cut) {
    return cut.fps_num / cut.fps_den;
}

// 30 for 29.97, 25 for 25, 60 for 59.94: the frame count timecode uses per second
function nominalFps(fps) {
    return Math.round(fps);
}

// Frames dropped each minute in drop-frame timecode: 2 at 29.97, 4 at 59.94
function droppedFrames(fps) {
    return Math.round(nominalFps(fps) * 0.066666);
}

function isDropFrame(timecode) {
    return typeof timecode === 'string' && timecode.includes(';');
}

// "01:00:00:00" (or "01:00:00;00" drop-frame) to a frame number
function timecodeToFrames(timecode, fps) {
    const parts = (timecode || '00:00:00:00').split(/[:;.]/).map(Number);
    if (parts.length !== 4 || parts.some(Number.isNaN)) return 0;
    const [h, m, s, f] = parts;
    const base = nominalFps(fps);
    let frames = ((h * 60 + m) * 60 + s) * base + f;
    if (isDropFrame(timecode)) {
        const minutes = h * 60 + m;
        frames -= droppedFrames(fps) * (minutes - Math.floor(minutes / 10));
    }
    return frames;
}

// A frame number to "HH:MM:SS:FF" (";" before the frames in drop-frame)
function framesToTimecode(frames, fps, dropFrame = false) {
    const base = nominalFps(fps);
    let n = Math.max(0, Math.floor(frames));
    if (dropFrame) {
        const drop = droppedFrames(fps);
        const perMinute = base * 60 - drop;
        const perTenMinutes = base * 600 - drop * 9;
        const tens = Math.floor(n / perTenMinutes);
        const rest = n % perTenMinutes;
        n += drop * 9 * tens + (rest > drop ? drop * Math.floor((rest - drop) / perMinute) : 0);
    }
    const ff = n % base;
    const totalSeconds = Math.floor(n / base);
    const pad = (value) => String(value).padStart(2, '0');
    const hh = Math.floor(totalSeconds / 3600) % 24;
    const mm = Math.floor(totalSeconds / 60) % 60;
    const ss = totalSeconds % 60;
    return `${pad(hh)}:${pad(mm)}:${pad(ss)}${dropFrame ? ';' : ':'}${pad(ff)}`;
}

// The timecode of frame `frame` of a cut, counting from its start timecode
function cutTimecode(cut, frame) {
    const fps = cutFps(cut);
    const dropFrame = isDropFrame(cut.start_timecode);
    return framesToTimecode(timecodeToFrames(cut.start_timecode, fps) + frame, fps, dropFrame);
}

// The frame on screen at `seconds` into the proxy
function frameAtTime(seconds, fps) {
    return Math.max(0, Math.floor(seconds * fps + 1e-6));
}

// A time inside frame `frame`, so seeking there shows that frame
function timeOfFrame(frame, fps) {
    return (frame + 0.5) / fps;
}

function lastFrame(cut) {
    const fps = cutFps(cut);
    return Math.max(0, (cut.frame_count || Math.round((cut.duration_seconds || 0) * fps)) - 1);
}

// Where the picture sits inside a box of `boxWidth` × `boxHeight` when it is
// scaled to fit without cropping (letterboxed or pillarboxed)
function fittedRect(boxWidth, boxHeight, videoWidth, videoHeight) {
    if (!videoWidth || !videoHeight || !boxWidth || !boxHeight) {
        return { left: 0, top: 0, width: boxWidth, height: boxHeight };
    }
    // Fill the height when the box is wider than the picture, else the width
    const tall = boxWidth * videoHeight >= boxHeight * videoWidth;
    const width = tall ? (videoWidth * boxHeight) / videoHeight : boxWidth;
    const height = tall ? boxHeight : (videoHeight * boxWidth) / videoWidth;
    return { left: (boxWidth - width) / 2, top: (boxHeight - height) / 2, width, height };
}

// Which filmstrip tile shows the moment `seconds`
function filmstripTile(cut, seconds) {
    const frames = cut.filmstrip_frames || 1;
    const interval = cut.filmstrip_interval || 1;
    return Math.min(frames - 1, Math.max(0, Math.floor(seconds / interval)));
}

// --- Keys ----------------------------------------------------------------------

// What a key press does in the player, or null to leave it alone
function playerKeyAction(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return null;
    const target = event.target;
    if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return null;
    switch (event.key) {
        case ' ': return target && target.closest && target.closest('button') ? null : 'toggle';
        case 'k': case 'K': return 'pause';
        case 'l': case 'L': return 'forward';
        case 'j': case 'J': return 'reverse';
        case 'ArrowRight': case '.': return event.shiftKey ? 'second-forward' : 'frame-forward';
        case 'ArrowLeft': case ',': return event.shiftKey ? 'second-back' : 'frame-back';
        case 'Home': return 'start';
        case 'End': return 'end';
        case 'f': case 'F': return 'fullscreen';
        case 'm': case 'M': return 'mute';
        default: return null;
    }
}

// --- The player ----------------------------------------------------------------

function playerButton(icon, label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'player-button';
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = `<i class="bi ${icon}" aria-hidden="true"></i>`;
    return button;
}

function buildPlayerDom(container, cut) {
    container.classList.add('review-player');
    container.innerHTML = '';

    const screen = document.createElement('div');
    screen.className = 'player-screen';
    const video = document.createElement('video');
    video.className = 'player-video';
    video.playsInline = true;
    video.preload = 'auto';
    video.poster = cut.poster_url || '';
    video.src = cut.proxy_url;
    // Notes draw their callouts on this layer, over the picture
    const frameLayer = document.createElement('div');
    frameLayer.className = 'player-frame-layer';
    screen.append(video, frameLayer);

    const scrub = document.createElement('div');
    scrub.className = 'player-scrub';
    scrub.tabIndex = 0;
    scrub.setAttribute('role', 'slider');
    scrub.setAttribute('aria-label', 'Position');
    scrub.setAttribute('aria-valuemin', '0');
    scrub.setAttribute('aria-valuemax', String(lastFrame(cut)));
    scrub.innerHTML = `
        <div class="player-scrub-track"><div class="player-scrub-fill"></div></div>
        <div class="player-scrub-chapters"></div>
        <div class="player-scrub-marks"></div>
        <div class="player-scrub-head"></div>
        <div class="player-preview" hidden>
            <div class="player-preview-frame"></div>
            <div class="player-preview-chapter" hidden></div>
            <div class="player-preview-time"></div>
        </div>`;
    const preview = scrub.querySelector('.player-preview-frame');
    if (cut.filmstrip_url) {
        preview.style.backgroundImage = `url("${cut.filmstrip_url}")`;
        preview.style.backgroundSize = `${(cut.filmstrip_frames || 1) * 100}% 100%`;
    }

    const bar = document.createElement('div');
    bar.className = 'player-bar';
    const timecode = document.createElement('span');
    timecode.className = 'player-timecode';
    timecode.setAttribute('aria-live', 'off');
    const duration = document.createElement('span');
    duration.className = 'player-duration';
    duration.textContent = cutTimecode(cut, lastFrame(cut));

    const speed = document.createElement('select');
    speed.className = 'form-select player-speed';
    speed.setAttribute('aria-label', 'Speed');
    for (const rate of PLAYER_SPEEDS) {
        const option = document.createElement('option');
        option.value = String(rate);
        option.textContent = `${rate}×`;
        option.selected = rate === 1;
        speed.append(option);
    }
    const volume = document.createElement('input');
    volume.type = 'range';
    volume.className = 'form-range player-volume';
    volume.min = '0';
    volume.max = '1';
    volume.step = '0.05';
    volume.value = '1';
    volume.setAttribute('aria-label', 'Volume');

    const left = document.createElement('div');
    left.className = 'player-bar-group';
    left.append(
        playerButton('bi-skip-backward', 'Back one frame (Left arrow)', 'frame-back'),
        playerButton('bi-play-fill', 'Play (Space)', 'toggle'),
        playerButton('bi-skip-forward', 'Forward one frame (Right arrow)', 'frame-forward'),
        timecode,
        Object.assign(document.createElement('span'), { className: 'player-sep', textContent: '/' }),
        duration,
    );
    const right = document.createElement('div');
    right.className = 'player-bar-group player-bar-end';
    right.append(
        playerButton('bi-volume-up', 'Mute (M)', 'mute'),
        volume,
        speed,
        playerButton('bi-fullscreen', 'Full screen (F)', 'fullscreen'),
    );
    bar.append(left, right);

    container.append(screen, scrub, bar);
    return { video, screen, frameLayer, scrub, bar, timecode, speed, volume };
}

function createReviewPlayer(container, cut, { keyTarget = document } = {}) {
    const fps = cutFps(cut);
    const els = buildPlayerDom(container, cut);
    const { video, scrub } = els;
    const listeners = {};
    let frame = 0;
    let shuttle = 0; // >0 forward speed, <0 reverse speed, 0 not shuttling
    let reverseTimer = null;
    let frameLabel = null; // (frame) => text shown over the hover preview, such as a scene name
    let screenClick = null; // (event) => true when it handled a click on the picture

    const emit = (name, ...args) => (listeners[name] || []).forEach((fn) => fn(...args));

    function showFrame(newFrame) {
        frame = Math.min(lastFrame(cut), Math.max(0, newFrame));
        els.timecode.textContent = cutTimecode(cut, frame);
        const fraction = lastFrame(cut) ? frame / lastFrame(cut) : 0;
        scrub.style.setProperty('--player-position', `${fraction * 100}%`);
        scrub.setAttribute('aria-valuenow', String(frame));
        scrub.setAttribute('aria-valuetext', els.timecode.textContent);
        emit('frame', frame);
    }

    function seekToFrame(target) {
        const clamped = Math.min(lastFrame(cut), Math.max(0, Math.round(target)));
        video.currentTime = timeOfFrame(clamped, fps);
        showFrame(clamped);
    }

    function stopReverse() {
        if (reverseTimer !== null) {
            clearInterval(reverseTimer);
            reverseTimer = null;
        }
    }

    function pause() {
        stopReverse();
        shuttle = 0;
        video.pause();
        video.playbackRate = Number(els.speed.value);
        // Settle on a whole frame so notes land where the viewer sees them
        seekToFrame(frameAtTime(video.currentTime, fps));
    }

    function play(rate = Number(els.speed.value)) {
        stopReverse();
        video.playbackRate = rate;
        const started = video.play();
        if (started && started.catch) started.catch(() => {});
    }

    function toggle() {
        if (video.paused && reverseTimer === null) {
            shuttle = 0;
            play();
        } else {
            pause();
        }
    }

    // L: play forward, faster each press. From reverse, L stops first.
    function shuttleForward() {
        if (shuttle < 0) return pause();
        const next = SHUTTLE_SPEEDS.find((s) => s > shuttle) || SHUTTLE_SPEEDS.at(-1);
        shuttle = next;
        play(next);
    }

    // J: play backwards, faster each press. Browsers can't play in reverse, so step back on a timer.
    function shuttleReverse() {
        if (shuttle > 0) return pause();
        const next = SHUTTLE_SPEEDS.find((s) => s > -shuttle) || SHUTTLE_SPEEDS.at(-1);
        shuttle = -next;
        video.pause();
        stopReverse();
        const stepMs = 1000 / fps;
        reverseTimer = setInterval(() => {
            const target = frame - next;
            if (target <= 0) {
                seekToFrame(0);
                pause();
            } else {
                seekToFrame(target);
            }
        }, stepMs);
        updatePlayButton(true);
    }

    function step(frames) {
        if (!video.paused || reverseTimer !== null) pause();
        seekToFrame(frame + frames);
    }

    function toggleFullscreen() {
        if (document.fullscreenElement) document.exitFullscreen?.();
        else container.requestFullscreen?.();
    }

    function toggleMute() {
        video.muted = !video.muted;
        updateVolumeButton();
    }

    function updatePlayButton(playing = !video.paused) {
        const button = container.querySelector('[data-action="toggle"]');
        button.innerHTML = `<i class="bi ${playing ? 'bi-pause-fill' : 'bi-play-fill'}" aria-hidden="true"></i>`;
        button.setAttribute('aria-label', playing ? 'Pause (Space)' : 'Play (Space)');
        container.classList.toggle('is-playing', playing);
    }

    function updateVolumeButton() {
        const button = container.querySelector('[data-action="mute"]');
        const silent = video.muted || video.volume === 0;
        button.innerHTML = `<i class="bi ${silent ? 'bi-volume-mute' : 'bi-volume-up'}" aria-hidden="true"></i>`;
        button.setAttribute('aria-label', silent ? 'Unmute (M)' : 'Mute (M)');
    }

    const actions = {
        toggle,
        pause,
        forward: shuttleForward,
        reverse: shuttleReverse,
        'frame-forward': () => step(1),
        'frame-back': () => step(-1),
        'second-forward': () => step(Math.round(fps)),
        'second-back': () => step(-Math.round(fps)),
        start: () => step(-frame),
        end: () => step(lastFrame(cut) - frame),
        fullscreen: toggleFullscreen,
        mute: toggleMute,
    };

    // Buttons
    container.addEventListener('click', (event) => {
        const button = event.target.closest('.player-button');
        if (button && actions[button.dataset.action]) actions[button.dataset.action]();
    });
    els.screen.addEventListener('click', (event) => {
        if (event.target.closest('.player-frame-layer > *')) return;
        if (screenClick && screenClick(event)) return;
        toggle();
    });
    els.speed.addEventListener('change', () => {
        if (shuttle === 0) video.playbackRate = Number(els.speed.value);
    });
    els.volume.addEventListener('input', () => {
        video.volume = Number(els.volume.value);
        video.muted = video.volume === 0;
        updateVolumeButton();
    });

    // Keys
    function onKey(event) {
        const action = playerKeyAction(event);
        if (!action || !container.isConnected) return;
        event.preventDefault();
        actions[action]();
    }
    keyTarget.addEventListener('keydown', onKey);

    // Video
    video.addEventListener('timeupdate', () => {
        if (reverseTimer === null) showFrame(frameAtTime(video.currentTime, fps));
    });
    video.addEventListener('play', () => updatePlayButton(true));
    video.addEventListener('pause', () => updatePlayButton(reverseTimer !== null));
    video.addEventListener('ended', () => {
        shuttle = 0;
        updatePlayButton(false);
    });

    // Scrub bar: drag to seek; hover (with a mouse) to see the filmstrip
    function frameAtPointer(event) {
        const box = scrub.getBoundingClientRect();
        const fraction = box.width ? Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) : 0;
        return { fraction, frame: Math.round(fraction * lastFrame(cut)) };
    }
    let dragging = false;
    scrub.addEventListener('pointerdown', (event) => {
        dragging = true;
        scrub.setPointerCapture?.(event.pointerId);
        if (!video.paused || reverseTimer !== null) pause();
        seekToFrame(frameAtPointer(event).frame);
    });
    scrub.addEventListener('pointermove', (event) => {
        const { fraction, frame: hovered } = frameAtPointer(event);
        if (dragging) seekToFrame(hovered);
        if (event.pointerType === 'mouse' || dragging) showPreview(fraction, hovered);
    });
    const endDrag = () => { dragging = false; };
    scrub.addEventListener('pointerup', endDrag);
    scrub.addEventListener('pointercancel', endDrag);
    scrub.addEventListener('pointerleave', () => { if (!dragging) hidePreview(); });

    function showPreview(fraction, hovered) {
        const box = scrub.querySelector('.player-preview');
        const tile = filmstripTile(cut, hovered / fps);
        const frames = cut.filmstrip_frames || 1;
        box.hidden = false;
        box.style.setProperty('--preview-x', `${fraction * 100}%`);
        box.querySelector('.player-preview-frame').style.backgroundPosition =
            `${frames > 1 ? (tile / (frames - 1)) * 100 : 0}% 0`;
        box.querySelector('.player-preview-time').textContent = cutTimecode(cut, hovered);
        const label = box.querySelector('.player-preview-chapter');
        label.textContent = frameLabel ? frameLabel(hovered) || '' : '';
        label.hidden = !label.textContent;
    }

    function hidePreview() {
        scrub.querySelector('.player-preview').hidden = true;
    }

    // The picture's box inside the screen, in pixels
    function pictureRect() {
        const box = video.getBoundingClientRect();
        const screenBox = els.screen.getBoundingClientRect();
        const rect = fittedRect(box.width, box.height, video.videoWidth || cut.width, video.videoHeight || cut.height);
        return { ...rect, left: rect.left + box.left - screenBox.left, top: rect.top + box.top - screenBox.top };
    }

    // Where a pointer event lands on the picture, 0 to 1 across and down, or null off it
    function pointOnPicture(event) {
        const rect = pictureRect();
        const screenBox = els.screen.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const x = (event.clientX - screenBox.left - rect.left) / rect.width;
        const y = (event.clientY - screenBox.top - rect.top) / rect.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) return null;
        return { x, y };
    }

    video.addEventListener('loadedmetadata', () => emit('resize'));
    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => emit('resize')).observe(els.screen);
    }

    showFrame(0);

    return {
        video,
        element: container,
        scrubMarks: scrub.querySelector('.player-scrub-marks'),
        scrubChapters: scrub.querySelector('.player-scrub-chapters'),
        setFrameLabel(fn) { frameLabel = fn; },
        screen: els.screen,
        frameLayer: els.frameLayer,
        pictureRect,
        pointOnPicture,
        setScreenClick(fn) { screenClick = fn; },
        get frame() { return frame; },
        get playing() { return !video.paused || reverseTimer !== null; },
        fps,
        lastFrame: () => lastFrame(cut),
        timecode: (n) => cutTimecode(cut, n),
        seekToFrame,
        pause,
        play: () => play(),
        on(name, fn) {
            (listeners[name] = listeners[name] || []).push(fn);
        },
        destroy() {
            stopReverse();
            keyTarget.removeEventListener('keydown', onKey);
        },
        _actions: actions,
    };
}
