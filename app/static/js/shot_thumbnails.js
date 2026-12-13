// Shot thumbnails drawn as SVG layers (issue 376, epic 382).
//
// A thumbnail is a list of layers, drawn back to front in six slots:
// setting, subject, props, screen, text and badge. Each layer names a piece of
// art and its options: { slot: 'subject', art: 'presenter', x: 200, scale: 1 }.
// The art holds no colours: every shape wears a th-* class, and the classes
// take the theme's tokens and the section's colour (--scene) in storyboard.css.
// So a picture is sharp at any size, follows the dark theme and matches its
// section.

const THUMBNAIL_SLOTS = ['setting', 'subject', 'props', 'screen', 'text', 'badge'];
const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_HEIGHT = 180;
const THUMBNAIL_MAX_PEOPLE = 4;
const THUMBNAIL_MAX_TEXT = 34;

function thumbnailEscape(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function thumbnailNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function thumbnailRange(count, each) {
    return Array.from({ length: count }, (_, i) => each(i)).join('');
}

// Where the floor meets the wall for each camera height
const THUMBNAIL_HORIZON = { eye: 112, high: 62, low: 150 };

// ---- The art, by slot ----

const THUMBNAIL_ART = {
    setting: {
        plain: () => '<rect class="th-wall" width="320" height="180"/>',
        room: (o) => {
            const y = THUMBNAIL_HORIZON[o.horizon] || THUMBNAIL_HORIZON.eye;
            return `<rect class="th-wall" width="320" height="180"/>
                <rect class="th-wall2" x="24" y="${y - 84}" width="58" height="46" rx="3"/><rect class="th-accent th-soft" x="30" y="${y - 78}" width="46" height="34" rx="2"/>
                <rect class="th-wall2" x="236" y="${y - 70}" width="64" height="5" rx="2"/><rect class="th-mid th-soft" x="244" y="${y - 88}" width="12" height="18" rx="2"/><rect class="th-accent th-soft" x="260" y="${y - 82}" width="10" height="12" rx="2"/>
                <rect class="th-floor" y="${y}" width="320" height="${180 - y}"/><rect class="th-line" y="${y}" width="320" height="2"/>`;
        },
        studio: () => `<rect class="th-wall" width="320" height="180"/>
            <circle class="th-accent th-faint" cx="232" cy="62" r="92"/><circle class="th-accent th-faint" cx="232" cy="62" r="54"/>
            <rect class="th-wall2" x="20" y="30" width="54" height="72" rx="4"/><rect class="th-paper th-strong" x="26" y="36" width="42" height="26" rx="2"/><rect class="th-accent th-soft" x="26" y="68" width="42" height="28" rx="2"/>`,
        bench: () => `<rect class="th-wall" width="320" height="180"/>
            <g class="th-wall2">${thumbnailRange(40, i => `<circle cx="${20 + (i % 10) * 31}" cy="${16 + Math.floor(i / 10) * 22}" r="1.6"/>`)}</g>
            <rect class="th-line" x="18" y="52" width="92" height="5" rx="2"/><rect class="th-accent th-soft" x="26" y="34" width="16" height="18" rx="2"/><rect class="th-mid th-soft" x="46" y="40" width="12" height="12" rx="2"/><rect class="th-mid th-soft" x="62" y="30" width="10" height="22" rx="2"/>
            <rect class="th-line" x="228" y="44" width="70" height="5" rx="2"/><circle class="th-mid th-soft" cx="246" cy="34" r="9"/><rect class="th-accent th-soft" x="262" y="26" width="24" height="18" rx="2"/>
            <rect class="th-floor" y="138" width="320" height="42"/><rect class="th-line" y="138" width="320" height="3"/>`,
        mat: () => `<rect class="th-floor" width="320" height="180"/><rect class="th-accent th-soft" x="14" y="10" width="292" height="160" rx="6"/>
            <g class="th-stroke-light th-soft" stroke-width="1">${thumbnailRange(13, i => `<line x1="${26 + i * 22}" y1="10" x2="${26 + i * 22}" y2="170"/>`)}${thumbnailRange(7, i => `<line x1="14" y1="${22 + i * 22}" x2="306" y2="${22 + i * 22}"/>`)}</g>`,
        outdoors: (o) => {
            const y = THUMBNAIL_HORIZON[o.horizon] || 118;
            return `<rect class="th-sky" width="320" height="180"/>
                <circle class="th-light th-strong" cx="258" cy="${Math.max(24, y - 78)}" r="14"/>
                <g class="th-light th-soft"><rect x="40" y="${Math.max(14, y - 86)}" width="64" height="12" rx="6"/><rect x="60" y="${Math.max(6, y - 94)}" width="40" height="12" rx="6"/><rect x="150" y="${Math.max(20, y - 66)}" width="48" height="10" rx="5"/></g>
                <path class="th-wall2" d="M0 ${y} L60 ${y - 34} L120 ${y - 10} L190 ${y - 46} L260 ${y - 14} L320 ${y - 30} L320 ${y} Z"/>
                <rect class="th-floor" y="${y}" width="320" height="${180 - y}"/><rect class="th-accent th-soft" y="${y}" width="320" height="3"/>`;
        },
        aerial: () => `<rect class="th-floor" width="320" height="180"/>
            <g class="th-wall2"><rect x="0" y="0" width="120" height="70"/><rect x="140" y="20" width="180" height="60"/><rect x="30" y="100" width="150" height="80"/></g>
            <rect class="th-accent th-soft" x="200" y="100" width="120" height="80"/>
            <g class="th-stroke-light th-strong" stroke-width="6" fill="none"><path d="M128 0 L132 86 L20 92"/><path d="M132 86 L190 92 L194 180"/></g>
            <g class="th-mid th-soft"><circle cx="60" cy="36" r="12"/><circle cx="92" cy="50" r="9"/><circle cx="250" cy="140" r="12"/></g>`,
        screen: () => `<rect class="th-dark" width="320" height="180"/><rect class="th-screen" x="10" y="10" width="300" height="160" rx="6"/>
            <g class="th-mid"><circle cx="22" cy="21" r="3"/><circle cx="33" cy="21" r="3"/><circle cx="44" cy="21" r="3"/></g><rect class="th-mid th-soft" x="10" y="31" width="300" height="1"/>`,
    },
    subject: {
        // Head and shoulders, standing on the bottom edge. scale 1 fills about two thirds of the height.
        presenter: (o) => thumbnailPeople(o, (x, s) => `<g transform="translate(${x} ${thumbnailNumber(o.y, 180)}) scale(${s})">
            <path class="th-accent" d="M-62 0 C-62 -44 -36 -58 0 -58 C36 -58 62 -44 62 0 Z"/><path class="th-light th-strong" d="M-14 -58 L0 -40 L14 -58 Z"/>
            <rect class="th-skin" x="-11" y="-74" width="22" height="20" rx="8"/><circle class="th-skin" cx="0" cy="-96" r="30"/>
            <path class="th-dark" d="M-30 -100 C-30 -132 30 -132 30 -100 C18 -114 -16 -116 -30 -100 Z"/></g>`),
        // A whole person, feet on the ground
        figure: (o) => thumbnailPeople(o, (x, s) => `<g transform="translate(${x} ${thumbnailNumber(o.y, 160)}) scale(${s})">
            <rect class="th-dark" x="-13" y="-62" width="11" height="62" rx="4"/><rect class="th-dark" x="2" y="-62" width="11" height="62" rx="4"/>
            <rect class="th-accent" x="-20" y="-124" width="40" height="70" rx="12"/>
            <rect class="th-skin" x="-5" y="-134" width="10" height="12" rx="4"/><circle class="th-skin" cx="0" cy="-148" r="16"/>
            <path class="th-dark" d="M-16 -150 C-16 -168 16 -168 16 -150 C10 -158 -8 -159 -16 -150 Z"/></g>`),
        // Seen from straight above
        overhead: (o) => thumbnailPeople(o, (x, s) => `<g transform="translate(${x} ${thumbnailNumber(o.y, 92)}) scale(${s})">
            <rect class="th-accent" x="-34" y="-16" width="68" height="32" rx="16"/><circle class="th-dark" cx="0" cy="0" r="16"/><circle class="th-skin" cx="0" cy="-17" r="5"/></g>`),
        hands: (o) => {
            const l = thumbnailNumber(o.left, 70);
            const r = thumbnailNumber(o.right, 208);
            return `<g class="th-skin"><path d="M${l} 180 C${l - 4} 150 ${l + 10} 128 ${l + 24} 128 C${l + 40} 128 ${l + 46} 150 ${l + 42} 180 Z"/>
                <path d="M${r} 180 C${r - 4} 150 ${r + 2} 124 ${r + 20} 124 C${r + 36} 124 ${r + 48} 150 ${r + 44} 180 Z"/></g>
                <g class="th-accent"><rect x="${l - 6}" y="166" width="56" height="14"/><rect x="${r - 6}" y="166" width="58" height="14"/></g>`;
        },
        // The back of someone's head and shoulder in the near corner
        shoulder: () => `<g class="th-dark"><path d="M-10 180 C-10 120 30 96 78 100 C110 104 128 140 130 180 Z"/><circle cx="56" cy="74" r="38"/></g>`,
    },
    props: {
        // Things on a surface with nobody in shot
        objects: (o) => {
            const y = thumbnailNumber(o.y, 138);
            return `<rect class="th-accent" x="96" y="${y - 54}" width="64" height="54" rx="5"/><rect class="th-paper th-strong" x="106" y="${y - 44}" width="44" height="18" rx="2"/>
                <rect class="th-dark" x="172" y="${y - 30}" width="46" height="30" rx="4"/><circle class="th-mid" cx="195" cy="${y - 15}" r="8"/>
                <rect class="th-mid th-strong" x="228" y="${y - 76}" width="14" height="76" rx="5"/><rect class="th-accent th-soft" x="226" y="${y - 86}" width="18" height="12" rx="3"/>`;
        },
        // The same things, seen from above
        parts: () => `<g transform="translate(160 84)"><rect class="th-paper" x="-78" y="-44" width="96" height="88" rx="5"/>
            <g class="th-stroke-line" stroke-width="2">${thumbnailRange(4, i => `<line x1="-66" y1="${-24 + i * 16}" x2="${[2, -14, -4, -22][i]}" y2="${-24 + i * 16}"/>`)}</g>
            <rect class="th-dark" x="34" y="-36" width="44" height="32" rx="4"/><rect class="th-accent" x="40" y="-30" width="14" height="10" rx="2"/>
            <circle class="th-mid" cx="46" cy="26" r="10"/><circle class="th-accent" cx="70" cy="26" r="6"/></g>`,
    },
    screen: {
        window: () => `<g class="th-mid th-strong">${thumbnailRange(5, i => `<rect x="24" y="${46 + i * 16}" width="${[190, 150, 210, 120, 170][i]}" height="6" rx="3"/>`)}</g>
            <rect class="th-accent" x="24" y="132" width="150" height="8" rx="4"/>
            <path class="th-light" d="M236 96 L236 128 L245 120 L251 134 L256 132 L250 118 L262 118 Z"/>`,
    },
    text: {
        lower_third: (o) => {
            const text = String(o.text || '').slice(0, THUMBNAIL_MAX_TEXT);
            if (!text) return '';
            const width = Math.min(292, 26 + text.length * 7.4);
            return `<rect class="th-paper" x="14" y="140" width="${width.toFixed(1)}" height="26" rx="5"/><rect class="th-accent" x="14" y="140" width="5" height="26" rx="2"/>
                <text class="th-text th-ink" x="28" y="157.5" font-size="13" font-weight="700">${thumbnailEscape(text)}</text>`;
        },
    },
    badge: {
        label: (o) => {
            const text = String(o.text || '').slice(0, 24);
            if (!text) return '';
            const width = text.length * 6.4 + 16;
            return `<rect class="th-dark th-strong" x="${(308 - width).toFixed(1)}" y="10" width="${width.toFixed(1)}" height="20" rx="10"/>
                <text class="th-text th-light" x="300" y="24" text-anchor="end" font-size="11" font-weight="600">${thumbnailEscape(text)}</text>`;
        },
        // An arrow for a camera move: pan, tilt, dolly, zoom or track
        move: (o) => {
            const paths = {
                pan: 'M16 22 H46 M38 15 L46 22 L38 29',
                track: 'M16 22 H46 M38 15 L46 22 L38 29 M24 15 L16 22 L24 29',
                tilt: 'M31 36 V10 M24 18 L31 10 L38 18',
                dolly: 'M16 34 L44 12 M33 11 L44 12 L43 23',
                zoom: 'M18 14 L28 20 M44 14 L34 20 M18 34 L28 28 M44 34 L34 28',
            };
            const d = paths[o.kind];
            return d ? `<rect class="th-dark th-strong" x="8" y="6" width="46" height="34" rx="6"/><path class="th-stroke-light" d="${d}" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : '';
        },
    },
};

// One to four of a figure, spread across the frame
function thumbnailPeople(options, draw) {
    const count = Math.max(1, Math.min(THUMBNAIL_MAX_PEOPLE, Math.round(thumbnailNumber(options.count, 1))));
    const scale = thumbnailNumber(options.scale, 1);
    if (count === 1) return draw(thumbnailNumber(options.x, 160), scale);
    return thumbnailRange(count, i => draw(Math.round(THUMBNAIL_WIDTH * (i + 1) / (count + 1)), scale));
}

// ---- Which layers a shot gets ----

// Head and shoulders at each film framing: how big, and how far down
const THUMBNAIL_FRAMING = {
    medium: { scale: 0.85 },
    medium_close: { scale: 1.05 },
    close: { scale: 1.5, y: 196 },
    extreme_close: { scale: 2.5, y: 300 },
};

// The layers for a kind of shot (see shot_kinds.js), when the card has no thumbnail of its own
function thumbnailLayersForKind(kind) {
    switch (kind) {
    case 'talking_head':
        return [{ slot: 'setting', art: 'studio' }, { slot: 'subject', art: 'presenter', x: 176, scale: 1.05 }];
    case 'screen_recording':
        return [{ slot: 'setting', art: 'screen' }, { slot: 'screen', art: 'window' }];
    case 'broll':
        return [{ slot: 'setting', art: 'bench' }, { slot: 'props', art: 'objects' }];
    case 'top_down':
        return [{ slot: 'setting', art: 'mat' }, { slot: 'props', art: 'parts' }, { slot: 'subject', art: 'hands', left: 30, right: 246 }];
    case 'wide':
        return [{ slot: 'setting', art: 'outdoors' }, { slot: 'subject', art: 'figure', scale: 0.5, y: 150 }];
    case 'ots':
        return [{ slot: 'setting', art: 'room' }, { slot: 'subject', art: 'presenter', x: 214, scale: 0.85 }, { slot: 'subject', art: 'shoulder' }];
    case 'two_shot':
        return [{ slot: 'setting', art: 'room' }, { slot: 'subject', art: 'presenter', count: 2, scale: 0.8 }];
    case 'pov':
        return [{ slot: 'setting', art: 'room' }, { slot: 'subject', art: 'hands' }];
    case 'high_angle':
        return [{ slot: 'setting', art: 'room', horizon: 'high' }, { slot: 'subject', art: 'figure', scale: 0.62, y: 166 }];
    case 'low_angle':
        return [{ slot: 'setting', art: 'room', horizon: 'low' }, { slot: 'subject', art: 'presenter', scale: 1.25 }];
    case 'aerial':
        return [{ slot: 'setting', art: 'aerial' }];
    default: {
        const framing = THUMBNAIL_FRAMING[kind] || THUMBNAIL_FRAMING.medium;
        return [{ slot: 'setting', art: kind === 'extreme_close' ? 'plain' : 'room' }, { slot: 'subject', art: 'presenter', ...framing }];
    }
    }
}

// A thumbnail saved with the old editor (placeholder_config), as layers
const THUMBNAIL_CONFIG_FRAMING = {
    wide: 'wide', medium: 'medium', medium_close_up: 'medium_close', close_up: 'close',
    extreme_close_up: 'extreme_close', two_shot: 'two_shot', ots: 'ots', pov: 'pov',
};

function thumbnailLayersFromConfig(config) {
    const kind = THUMBNAIL_CONFIG_FRAMING[config.framing] || 'medium';
    const people = Math.max(0, Math.min(THUMBNAIL_MAX_PEOPLE, Math.round(thumbnailNumber(config.people, 1))));
    const aerial = config.angle === 'aerial';
    const horizon = { high: 'high', low: 'low' }[config.angle];
    const outside = config.background === 'exterior' || config.sky === true;

    let setting;
    if (aerial) setting = { slot: 'setting', art: outside ? 'aerial' : 'mat' };
    else if (config.background === 'none' && !outside) setting = { slot: 'setting', art: 'plain' };
    else setting = { slot: 'setting', art: outside ? 'outdoors' : 'room', ...(horizon ? { horizon } : {}) };

    const layers = [setting];
    if (people > 0) {
        if (aerial) {
            layers.push({ slot: 'subject', art: 'overhead', count: people });
        } else if (kind === 'pov') {
            layers.push({ slot: 'subject', art: 'figure', count: people, scale: 0.5, y: 150 }, { slot: 'subject', art: 'hands' });
        } else if (kind === 'wide') {
            layers.push({ slot: 'subject', art: 'figure', count: people, scale: 0.5, y: 150 });
        } else if (kind === 'ots') {
            layers.push({ slot: 'subject', art: 'presenter', count: people, scale: 0.85, ...(people === 1 ? { x: 214 } : {}) }, { slot: 'subject', art: 'shoulder' });
        } else {
            const framing = kind === 'two_shot' ? { scale: 0.8 } : THUMBNAIL_FRAMING[kind];
            // Several people stand further back so they fit
            const scale = people > 2 ? Math.min(framing.scale, 0.7) : framing.scale;
            layers.push({ slot: 'subject', art: 'presenter', count: people, ...framing, scale });
        }
    } else if (kind === 'pov' && !aerial) {
        layers.push({ slot: 'subject', art: 'hands' });
    }
    if (config.label) layers.push({ slot: 'text', art: 'lower_third', text: config.label });
    if (config.move && config.move !== 'none') layers.push({ slot: 'badge', art: 'move', kind: config.move });
    return layers;
}

// A card's layers: its own thumbnail if it has one, else the picture for its kind of shot
function shotThumbnailLayers(card) {
    if (card && card.placeholder_config) return thumbnailLayersFromConfig(card.placeholder_config);
    const kind = typeof shotKind === 'function' ? shotKind(card && card.camera_direction) : null;
    return thumbnailLayersForKind(kind);
}

// ---- Drawing ----

function thumbnailLayerSvg(layer) {
    const draw = THUMBNAIL_ART[layer.slot] && Object.prototype.hasOwnProperty.call(THUMBNAIL_ART[layer.slot], layer.art)
        ? THUMBNAIL_ART[layer.slot][layer.art] : null;
    const body = draw ? draw(layer) : '';
    return body ? `<g class="th-layer th-layer-${layer.slot}" data-art="${layer.art}">${body}</g>` : '';
}

// The layers as one SVG, back to front by slot. `label` names the picture for
// a screen reader; without one it is decoration.
function thumbnailSvg(layers, { label } = {}) {
    const ordered = (layers || [])
        .filter(layer => layer && THUMBNAIL_SLOTS.includes(layer.slot))
        .map((layer, index) => ({ layer, index }))
        .sort((a, b) => THUMBNAIL_SLOTS.indexOf(a.layer.slot) - THUMBNAIL_SLOTS.indexOf(b.layer.slot) || a.index - b.index);
    const name = label ? `role="img" aria-label="${thumbnailEscape(label)}"` : 'aria-hidden="true"';
    return `<svg class="shot-thumb" viewBox="0 0 ${THUMBNAIL_WIDTH} ${THUMBNAIL_HEIGHT}" preserveAspectRatio="xMidYMid slice" focusable="false" ${name}>${ordered.map(({ layer }) => thumbnailLayerSvg(layer)).join('')}</svg>`;
}

function shotThumbnailSvg(card, options) {
    return thumbnailSvg(shotThumbnailLayers(card), options);
}

if (typeof module !== 'undefined') {
    module.exports = {
        THUMBNAIL_SLOTS, THUMBNAIL_ART, thumbnailLayersForKind, thumbnailLayersFromConfig,
        shotThumbnailLayers, thumbnailSvg, shotThumbnailSvg,
    };
}
