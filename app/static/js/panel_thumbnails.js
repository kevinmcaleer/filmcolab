// Shot pictures for the Final Cut panel. The storyboard draws its thumbnails
// in the browser (shot_thumbnails.js) and colours them with the theme's CSS,
// so the panel loads this page out of sight, lets it draw every shot the same
// way, and is handed each picture as a PNG through the `filmcolab` message
// handler: { type: 'thumbnail', id, png } per shot, then { type: 'thumbnails-done' }.

const PANEL_THUMBNAIL_SCALE = 2;
const PANEL_SCENE_COLOURS = 8;
// What a shape's look is made of, copied onto it so the picture stands alone
const PANEL_THUMBNAIL_STYLES = ['fill', 'stroke', 'stroke-width', 'opacity', 'font-family', 'font-size', 'font-weight'];

// Every shot of the outline with its section's place, which sets its colour
function panelThumbnailShots(outline) {
    const shots = [];
    ((outline && outline.scenes) || []).forEach((scene, sceneIndex) => {
        (scene.shots || []).forEach(shot => shots.push({ shot, sceneIndex }));
    });
    return shots;
}

function panelSceneColourClass(sceneIndex) {
    return `scene-colour-${(sceneIndex % PANEL_SCENE_COLOURS) + 1}`;
}

// The token from #token=... in the address, removed from the address once read
function panelTokenFromHash() {
    const match = window.location.hash.match(/token=([^&]+)/);
    if (!match) return null;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return decodeURIComponent(match[1]);
}

function panelPost(message) {
    const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.filmcolab;
    if (handler) handler.postMessage(message);
}

// The drawing with each shape's computed look written onto it, as a
// standalone SVG document
function panelStandaloneSvg(svg) {
    const copy = svg.cloneNode(true);
    const shapes = [svg, ...svg.querySelectorAll('*')];
    const copies = [copy, ...copy.querySelectorAll('*')];
    shapes.forEach((shape, index) => {
        const look = getComputedStyle(shape);
        PANEL_THUMBNAIL_STYLES.forEach(name => {
            const value = look.getPropertyValue(name);
            if (value) copies[index].style.setProperty(name, value);
        });
    });
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', THUMBNAIL_WIDTH);
    copy.setAttribute('height', THUMBNAIL_HEIGHT);
    return new XMLSerializer().serializeToString(copy);
}

function panelLoadImage(source) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('The picture did not load'));
        image.src = source;
    });
}

function panelCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = THUMBNAIL_WIDTH * PANEL_THUMBNAIL_SCALE;
    canvas.height = THUMBNAIL_HEIGHT * PANEL_THUMBNAIL_SCALE;
    return canvas;
}

// A picture of your own (issue 329), cropped to the frame like a still
async function panelPicturePng(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('The picture did not load');
    const address = URL.createObjectURL(await response.blob());
    try {
        const image = await panelLoadImage(address);
        const canvas = panelCanvas();
        const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        canvas.getContext('2d').drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        return canvas.toDataURL('image/png');
    } finally {
        URL.revokeObjectURL(address);
    }
}

// One shot's drawing as a PNG. `holder` wears the section's colour.
async function panelDrawnPng(holder, shot) {
    holder.innerHTML = shotThumbnailSvg({ ...shot, picture_url: null }, { title: false });
    const svg = holder.querySelector('svg');
    const canvas = panelCanvas();
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(svg).backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const image = await panelLoadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(panelStandaloneSvg(svg))}`);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
}

async function panelDrawThumbnails(token) {
    const storyboardId = document.body.dataset.storyboardId;
    const response = await fetch(`/api/storyboards/${storyboardId}/cards/hierarchy`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
        panelPost({ type: 'thumbnails-done', count: 0 });
        return;
    }
    const host = document.getElementById('panel-thumbnails');
    let count = 0;
    for (const { shot, sceneIndex } of panelThumbnailShots(await response.json())) {
        const holder = document.createElement('div');
        holder.className = panelSceneColourClass(sceneIndex);
        host.replaceChildren(holder);
        let png = null;
        if (shot.picture_url) {
            try {
                png = await panelPicturePng(shot.picture_url);
            } catch (error) { /* fall back to the drawing */ }
        }
        try {
            if (!png) png = await panelDrawnPng(holder, shot);
            panelPost({ type: 'thumbnail', id: shot.id, png });
            count += 1;
        } catch (error) { /* the panel keeps its plain picture for this shot */ }
    }
    host.replaceChildren();
    panelPost({ type: 'thumbnails-done', count });
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        const token = panelTokenFromHash();
        if (token) panelDrawThumbnails(token);
    });
}

if (typeof module !== 'undefined') {
    module.exports = { panelThumbnailShots, panelSceneColourClass };
}
