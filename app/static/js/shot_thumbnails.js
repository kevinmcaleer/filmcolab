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
    if (value === null || value === undefined || value === '') return fallback;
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
        desk: () => `<rect class="th-wall" width="320" height="180"/><rect class="th-floor" y="126" width="320" height="54"/><rect class="th-line" y="126" width="320" height="3"/>
            <rect class="th-dark" x="212" y="46" width="88" height="58" rx="5"/><rect class="th-accent th-soft" x="217" y="51" width="78" height="48" rx="2"/><rect class="th-dark" x="250" y="104" width="12" height="22"/>`,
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
        notebook: (o) => thumbnailPlaced(o, 160, 92, `<g transform="rotate(-6)"><rect class="th-accent th-strong" x="-56" y="-62" width="104" height="124" rx="5"/><rect class="th-paper" x="-48" y="-56" width="96" height="112" rx="3"/>
            <g class="th-stroke-line" stroke-width="2">${thumbnailRange(5, i => `<line x1="-36" y1="${-36 + i * 16}" x2="${[30, 14, 24, 4, 18][i]}" y2="${-36 + i * 16}"/>`)}</g>
            <g class="th-accent">${thumbnailRange(3, i => `<circle cx="-41" cy="${-36 + i * 16}" r="2.5"/>`)}</g></g>
            <g transform="translate(66 -32) rotate(28)"><rect class="th-dark" width="8" height="78" rx="3"/><path class="th-mid" d="M0 78 L4 90 L8 78 Z"/></g>`),
        robot: (o) => thumbnailPlaced(o, 160, 140, `<rect class="th-dark" x="-20" y="-20" width="8" height="22" rx="3"/><rect class="th-dark" x="10" y="-20" width="8" height="22" rx="3"/>
            <rect class="th-accent" x="-30" y="0" width="24" height="7" rx="3"/><rect class="th-accent" x="4" y="0" width="24" height="7" rx="3"/>
            <rect class="th-paper th-edge" x="-36" y="-66" width="70" height="50" rx="18" stroke-width="2"/><rect class="th-paper th-edge" x="2" y="-104" width="40" height="44" rx="16" stroke-width="2"/>
            <circle class="th-dark" cx="28" cy="-86" r="4"/><path class="th-accent" d="M40 -82 L62 -76 L40 -70 Z"/><circle class="th-accent" cx="-18" cy="-42" r="5"/><circle class="th-accent th-soft" cx="-2" cy="-42" r="5"/>`),
        wires: (o) => thumbnailPlaced(o, 160, 138, `<g fill="none" stroke-width="4" stroke-linecap="round"><path class="th-stroke-accent" d="M-60 0 C-10 -50 10 20 50 -26"/><path class="th-stroke-dark" d="M-54 10 C0 -28 20 28 54 -16"/><path class="th-stroke-mid" d="M-58 18 C-4 -10 24 36 52 -6"/></g>
            <g class="th-mid"><rect x="46" y="-32" width="14" height="8" rx="2"/><rect x="50" y="-22" width="14" height="8" rx="2"/><rect x="48" y="-12" width="14" height="8" rx="2"/></g>`),
        servo: (o) => thumbnailPlaced(o, 160, 106, `<rect class="th-dark" x="-52" y="-8" width="104" height="10" rx="2"/><rect class="th-accent" x="-38" y="-30" width="76" height="62" rx="5"/>
            <circle class="th-paper th-edge" cx="-14" cy="-30" r="16" stroke-width="2"/><rect class="th-paper th-edge" x="-18" y="-66" width="8" height="40" rx="4" stroke-width="2"/><circle class="th-dark" cx="-14" cy="-30" r="4"/>`),
        controller: (o) => thumbnailPlaced(o, 160, 92, `<path class="th-dark" d="M-70 -30 C-40 -44 40 -44 70 -30 C92 -8 98 44 78 52 C60 58 50 26 30 22 L-30 22 C-50 26 -60 58 -78 52 C-98 44 -92 -8 -70 -30 Z"/>
            <circle class="th-mid" cx="-44" cy="-6" r="13"/><circle class="th-mid" cx="24" cy="14" r="11"/><circle class="th-light" cx="0" cy="-22" r="8"/>
            <circle class="th-accent" cx="50" cy="-18" r="5"/><circle class="th-light th-strong" cx="62" cy="-6" r="5"/><circle class="th-light th-soft" cx="38" cy="-6" r="5"/><circle class="th-accent th-soft" cx="50" cy="6" r="5"/>
            <rect class="th-mid" x="-34" y="10" width="20" height="6" rx="2"/><rect class="th-mid" x="-27" y="3" width="6" height="20" rx="2"/>`),
        board: (o) => thumbnailPlaced(o, 160, 88, `<rect class="th-accent" x="-88" y="-46" width="176" height="92" rx="6"/>
            <g class="th-light th-strong">${thumbnailRange(12, i => `<rect x="${-80 + i * 14}" y="-42" width="6" height="8" rx="1"/><rect x="${-80 + i * 14}" y="34" width="6" height="8" rx="1"/>`)}</g>
            <rect class="th-dark" x="-30" y="-16" width="44" height="32" rx="3"/><g class="th-light th-strong">${thumbnailRange(4, i => `<rect x="${34 + i * 12}" y="-14" width="8" height="28" rx="1"/>`)}</g>
            <circle class="th-dark th-soft" cx="-62" cy="0" r="8"/>`),
        pico: (o) => thumbnailPlaced(o, 160, 92, `<rect class="th-accent" x="-80" y="-28" width="160" height="56" rx="5"/>
            <g class="th-light th-strong">${thumbnailRange(14, i => `<rect x="${-72 + i * 10.6}" y="-26" width="5" height="7" rx="1"/><rect x="${-72 + i * 10.6}" y="19" width="5" height="7" rx="1"/>`)}</g>
            <rect class="th-mid" x="-86" y="-10" width="20" height="20" rx="2"/><rect class="th-dark" x="-6" y="-12" width="24" height="24" rx="2"/>
            <circle class="th-light" cx="-44" cy="0" r="5"/><rect class="th-dark th-soft" x="34" y="-8" width="26" height="16" rx="2"/>`),
        pi: (o) => thumbnailPlaced(o, 160, 90, `<rect class="th-accent" x="-84" y="-54" width="168" height="108" rx="8"/>
            <g class="th-light">${[[-74, -44], [74, -44], [-74, 44], [74, 44]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4"/>`).join('')}</g>
            <rect class="th-dark" x="-62" y="-50" width="112" height="12" rx="2"/><g class="th-light th-strong">${thumbnailRange(18, i => `<circle cx="${-57 + i * 6}" cy="-44" r="1.6"/>`)}</g>
            <rect class="th-dark" x="-44" y="-18" width="34" height="34" rx="3"/><rect class="th-dark th-soft" x="2" y="-12" width="22" height="22" rx="2"/>
            <g class="th-mid">${thumbnailRange(3, i => `<rect x="60" y="${-30 + i * 26}" width="30" height="20" rx="2"/>`)}</g>
            <rect class="th-mid" x="-70" y="40" width="22" height="16" rx="2"/><rect class="th-mid" x="-30" y="44" width="16" height="12" rx="2"/>`),
        breadboard: (o) => thumbnailPlaced(o, 160, 92, `<rect class="th-paper th-edge" x="-90" y="-50" width="180" height="100" rx="5" stroke-width="2"/>
            <rect class="th-accent th-soft" x="-84" y="-44" width="168" height="3"/><rect class="th-accent th-soft" x="-84" y="41" width="168" height="3"/><rect class="th-line" x="-84" y="-2" width="168" height="4"/>
            <g class="th-mid">${thumbnailRange(64, i => `<circle cx="${-78 + (i % 16) * 10.4}" cy="${[-30, -18, 18, 30][Math.floor(i / 16)]}" r="1.8"/>`)}</g>
            <rect class="th-dark" x="-16" y="-12" width="32" height="24" rx="2"/>
            <path class="th-stroke-accent" d="M-58 -30 C-58 -66 30 -66 34 -18" fill="none" stroke-width="3" stroke-linecap="round"/>`),
        motor: (o) => thumbnailPlaced(o, 160, 106, `<rect class="th-light th-edge" x="40" y="-5" width="34" height="10" rx="2" stroke-width="2"/>
            <rect class="th-mid" x="-50" y="-30" width="92" height="60" rx="10"/><rect class="th-accent" x="-22" y="-30" width="18" height="60"/>
            <rect class="th-dark" x="-62" y="-24" width="16" height="48" rx="4"/><circle class="th-dark" cx="42" cy="0" r="9"/>
            <g fill="none" stroke-width="3" stroke-linecap="round"><path class="th-stroke-accent" d="M-62 -10 C-84 -10 -80 -34 -96 -34"/><path class="th-stroke-dark" d="M-62 10 C-84 10 -80 30 -96 30"/></g>`),
        soldering_iron: (o) => thumbnailPlaced(o, 160, 96, `<g transform="rotate(-24)"><rect class="th-accent" x="-92" y="-11" width="82" height="22" rx="10"/><rect class="th-dark" x="-18" y="-9" width="26" height="18" rx="4"/>
            <rect class="th-mid" x="8" y="-4" width="62" height="8" rx="2"/><path class="th-light th-edge" d="M70 -4 L92 0 L70 4 Z" stroke-width="1"/>
            <path class="th-stroke-dark" d="M-92 0 C-112 0 -112 22 -126 30" fill="none" stroke-width="4" stroke-linecap="round"/></g>
            <g class="th-mid th-soft"><circle cx="84" cy="-58" r="6"/><circle cx="94" cy="-74" r="4"/></g>`),
        multimeter: (o) => thumbnailPlaced(o, 160, 92, `<rect class="th-accent" x="-38" y="-66" width="76" height="132" rx="12"/><rect class="th-screen" x="-28" y="-56" width="56" height="30" rx="4"/>
            <g class="th-light th-strong"><rect x="-20" y="-48" width="8" height="14" rx="1"/><rect x="-8" y="-48" width="8" height="14" rx="1"/><rect x="4" y="-48" width="8" height="14" rx="1"/></g>
            <circle class="th-dark" cx="0" cy="8" r="24"/><rect class="th-light" x="-2" y="-12" width="4" height="20" rx="2"/>
            <circle class="th-dark" cx="-14" cy="50" r="5"/><circle class="th-light th-strong" cx="14" cy="50" r="5"/>
            <g fill="none" stroke-width="3" stroke-linecap="round"><path class="th-stroke-dark" d="M-14 54 C-20 86 -70 60 -78 86"/><path class="th-stroke-accent" d="M14 54 C22 86 72 60 80 86"/></g>`),
        laptop: (o) => thumbnailPlaced(o, 160, 100, `<rect class="th-dark" x="-66" y="-52" width="132" height="84" rx="6"/><rect class="th-accent th-soft" x="-60" y="-46" width="120" height="72" rx="2"/>
            <g class="th-light th-strong"><rect x="-50" y="-36" width="60" height="5" rx="2"/><rect x="-50" y="-24" width="84" height="5" rx="2"/><rect x="-50" y="-12" width="44" height="5" rx="2"/></g>
            <path class="th-mid" d="M-84 32 L84 32 L74 46 L-74 46 Z"/><rect class="th-light th-soft" x="-16" y="35" width="32" height="5" rx="2"/>`),
        phone: (o) => thumbnailPlaced(o, 160, 92, `<rect class="th-dark" x="-30" y="-58" width="60" height="116" rx="11"/><rect class="th-accent th-soft" x="-25" y="-48" width="50" height="92" rx="4"/>
            <g class="th-light th-strong"><rect x="-18" y="-38" width="36" height="22" rx="4"/><rect x="-18" y="-8" width="28" height="5" rx="2"/><rect x="-18" y="4" width="36" height="5" rx="2"/></g>
            <rect class="th-light th-soft" x="-10" y="48" width="20" height="4" rx="2"/>`),
        printer: (o) => thumbnailPlaced(o, 160, 96, `<rect class="th-dark" x="-70" y="-62" width="10" height="118" rx="3"/><rect class="th-dark" x="60" y="-62" width="10" height="118" rx="3"/><rect class="th-dark" x="-70" y="-66" width="140" height="12" rx="4"/>
            <rect class="th-mid" x="-78" y="48" width="156" height="12" rx="4"/><rect class="th-line" x="-52" y="38" width="104" height="8" rx="2"/>
            <rect class="th-mid" x="-60" y="-28" width="120" height="6" rx="2"/><rect class="th-light th-edge" x="-14" y="-38" width="28" height="24" rx="3" stroke-width="2"/><path class="th-dark" d="M-5 -14 L5 -14 L0 -4 Z"/>
            <path class="th-accent" d="M-22 38 L-22 14 C-22 2 22 2 22 14 L22 38 Z"/><rect class="th-accent th-soft" x="-22" y="20" width="44" height="3"/>`),
        // The same things, seen from above
        parts: () => `<g transform="translate(160 84)"><rect class="th-paper" x="-78" y="-44" width="96" height="88" rx="5"/>
            <g class="th-stroke-line" stroke-width="2">${thumbnailRange(4, i => `<line x1="-66" y1="${-24 + i * 16}" x2="${[2, -14, -4, -22][i]}" y2="${-24 + i * 16}"/>`)}</g>
            <rect class="th-dark" x="34" y="-36" width="44" height="32" rx="4"/><rect class="th-accent" x="40" y="-30" width="14" height="10" rx="2"/>
            <circle class="th-mid" cx="46" cy="26" r="10"/><circle class="th-accent" cx="70" cy="26" r="6"/></g>`,
    },
    screen: {
        // The shot's first line is the first line on the screen
        window: (o) => {
            const text = String(o.text || '').slice(0, THUMBNAIL_MAX_TEXT);
            const first = text
                ? `<text class="th-mono th-light" x="24" y="54" font-size="11">${thumbnailEscape(text)}</text>`
                : '<rect class="th-mid th-strong" x="24" y="46" width="190" height="6" rx="3"/>';
            return `${first}<g class="th-mid th-strong">${thumbnailRange(4, i => `<rect x="24" y="${62 + i * 16}" width="${[150, 210, 120, 170][i]}" height="6" rx="3"/>`)}</g>
            <rect class="th-accent" x="24" y="132" width="150" height="8" rx="4"/>
            <path class="th-light" d="M236 96 L236 128 L245 120 L251 134 L256 132 L250 118 L262 118 Z"/>`;
        },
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

// A prop drawn around its own centre, moved and scaled into the frame
function thumbnailPlaced(options, x, y, body) {
    return `<g transform="translate(${thumbnailNumber(options.x, x)} ${thumbnailNumber(options.y, y)}) scale(${thumbnailNumber(options.scale, 1)})">${body}</g>`;
}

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

// ---- Composing a picture from the shot's own lines (issue 377) ----

// Words in a shot that name something there is a drawing of. Whole words,
// any case; the first prop listed wins when a line names several.
const THUMBNAIL_PROP_WORDS = [
    ['notebook', ['notebook', 'notes', 'sketch', 'diagram']],
    ['robot', ['robot', 'duck', 'droid']],
    ['wires', ['wire', 'wires', 'wiring', 'cable', 'cables', 'jumper', 'jumpers']],
    ['servo', ['servo', 'servos']],
    ['motor', ['motor', 'motors', 'stepper', 'gearbox']],
    ['controller', ['controller', 'gamepad', 'joystick', 'xbox']],
    ['pico', ['pico', 'esp32', 'microcontroller', 'arduino']],
    ['pi', ['raspberry', 'pi']],
    ['breadboard', ['breadboard', 'prototype', 'prototyping']],
    ['board', ['board', 'pcb', 'hat', 'shield']],
    ['soldering_iron', ['solder', 'soldering', 'soldered', 'desolder']],
    ['multimeter', ['multimeter', 'voltage', 'volts', 'continuity']],
    ['laptop', ['laptop', 'macbook', 'computer']],
    ['phone', ['phone', 'iphone', 'android', 'app']],
    ['printer', ['printer', 'printed', 'printing', 'filament']],
];

// What each drawing is called, for the gallery and the layer editor (#378)
const THUMBNAIL_ART_NAMES = {
    setting: { plain: 'Plain', room: 'Room', studio: 'Studio', bench: 'Workbench', desk: 'Desk', mat: 'Cutting mat', outdoors: 'Outdoors', aerial: 'From the air', screen: 'Screen' },
    subject: { presenter: 'Presenter', figure: 'Person', overhead: 'Person from above', hands: 'Hands', shoulder: 'Over the shoulder' },
    props: {
        objects: 'Things on a bench', parts: 'Parts from above', notebook: 'Notebook', robot: 'Robot', wires: 'Wires', servo: 'Servo',
        motor: 'Motor', controller: 'Controller', board: 'Circuit board', pico: 'Pico', pi: 'Raspberry Pi', breadboard: 'Breadboard',
        soldering_iron: 'Soldering iron', multimeter: 'Multimeter', laptop: 'Laptop', phone: 'Phone', printer: '3D printer',
    },
    screen: { window: 'Window' },
    text: { lower_third: 'Lower third' },
    badge: { label: 'Label', move: 'Camera move' },
};

// Every drawing as { slot, art, name, layers }, where layers show it on its own:
// a setting alone, anything else over a plain setting
function thumbnailArtList() {
    const samples = { text: { text: 'On-screen text' }, badge: { text: 'B-roll', kind: 'pan' } };
    return THUMBNAIL_SLOTS.flatMap(slot => Object.keys(THUMBNAIL_ART[slot]).map(art => ({
        slot, art, name: THUMBNAIL_ART_NAMES[slot][art],
        layers: slot === 'setting' ? [{ slot, art }]
            : [{ slot: 'setting', art: slot === 'screen' ? 'screen' : 'plain' }, { slot, art, ...(samples[slot] || {}) }],
    })));
}
const THUMBNAIL_MAX_PROPS = 2;

// "// Part: SG90 servo", as the parts list reads it (issue 327)
const THUMBNAIL_PART_LINE = /^\/\/\s*part\s*:\s*(.*)$/i;
const THUMBNAIL_CUE_LINE = /^\/\/\s*(b[- ]?roll|on[- ]screen(?: text)?)\s*:\s*(.*)$/i;

// What a shot's lines say about its picture
function thumbnailShotFacts(card) {
    const lines = String((card && card.markdown_content) || '').split('\n').map(line => line.trim());
    const facts = { onScreen: '', broll: [], parts: [], spoken: [] };
    for (const line of lines) {
        const cue = line.match(THUMBNAIL_CUE_LINE);
        const part = line.match(THUMBNAIL_PART_LINE);
        if (cue && cue[2].trim()) {
            if (/^b/i.test(cue[1])) facts.broll.push(cue[2].trim());
            else if (!facts.onScreen) facts.onScreen = cue[2].trim();
        } else if (part && part[1].trim()) {
            facts.parts.push(part[1].trim());
        } else if (line && !line.startsWith('//')) {
            facts.spoken.push(line);
        }
    }
    return facts;
}

// The props a piece of text names, in the order the text names them
function thumbnailPropsIn(text) {
    const found = [];
    for (const word of String(text || '').toLowerCase().split(/[^a-z0-9]+/)) {
        const match = THUMBNAIL_PROP_WORDS.find(([, words]) => words.includes(word));
        if (match && !found.includes(match[0])) found.push(match[0]);
    }
    // A "Raspberry Pi Pico" is a Pico, not a Pi and a Pico
    if (found.includes('pico')) return found.filter(art => art !== 'pi');
    return found;
}

// A title someone typed, not the "!" line repeated
function thumbnailTypedTitle(card) {
    const title = String((card && card.title) || '').trim();
    return title && title !== String(card.camera_direction || '').trim() ? title : '';
}

function thumbnailPropLayers(props, { topDown = false, small = false, x = null } = {}) {
    if (small) return [{ slot: 'props', art: props[0], x: x ?? 70, y: 150, scale: 0.42 }];
    if (props.length === 1) return [{ slot: 'props', art: props[0], ...(topDown ? { x: 160, y: 86, scale: 0.9 } : {}) }];
    // Two things side by side, a little smaller
    return props.slice(0, THUMBNAIL_MAX_PROPS).map((art, i) => ({
        slot: 'props', art, x: i === 0 ? 96 : 226, y: topDown ? 88 : 126, scale: 0.62,
    }));
}

// The layers for a shot, chosen from its kind and its own lines. Cues come
// first (// B-roll:, // Part:, // On screen:), then the title, then what is
// said. The card's id varies the details so two shots of a kind in a row do
// not match. `title: false` leaves the title out of the picture, for a card
// that already shows it underneath.
function composeThumbnailLayers(card, { title: withTitle = true } = {}) {
    const kind = typeof shotKind === 'function' ? shotKind(card && card.camera_direction) : null;
    const facts = thumbnailShotFacts(card);
    const title = thumbnailTypedTitle(card);
    const seed = Math.abs(Math.round(thumbnailNumber(card && card.id, 0)));
    const cued = thumbnailPropsIn([...facts.broll, ...facts.parts].join(' '));
    const named = cued.length ? cued : thumbnailPropsIn(`${title} ${facts.spoken.join(' ')}`);
    const props = named.slice(0, THUMBNAIL_MAX_PROPS);
    const text = facts.onScreen || (withTitle ? title : '');
    let layers;

    if (kind === 'screen_recording') {
        layers = [{ slot: 'setting', art: 'screen' }, { slot: 'screen', art: 'window', ...(facts.spoken[0] ? { text: facts.spoken[0] } : {}) }];
    } else if (kind === 'top_down') {
        layers = [{ slot: 'setting', art: 'mat' },
            ...(props.length ? thumbnailPropLayers(props, { topDown: true }) : [{ slot: 'props', art: 'parts' }]),
            { slot: 'subject', art: 'hands', left: 30 - (seed % 2) * 10, right: 246 + (seed % 3) * 6 }];
    } else if (kind === 'broll' || (kind === null && props.length)) {
        // The thing itself, nobody in shot
        layers = [{ slot: 'setting', art: seed % 3 === 1 ? 'desk' : 'bench' },
            ...(props.length ? thumbnailPropLayers(props) : [{ slot: 'props', art: 'objects' }])];
    } else if (kind === 'talking_head') {
        const right = seed % 2 === 0;
        layers = [{ slot: 'setting', art: seed % 3 === 2 ? 'bench' : 'studio' },
            { slot: 'subject', art: 'presenter', x: right ? 196 : 124, scale: [1.05, 0.98, 1.12][seed % 3] },
            // What they are talking about sits beside them, unless on-screen text needs the room
            ...(props.length && !text ? thumbnailPropLayers(props, { small: true, x: right ? 70 : 250 }) : [])];
    } else {
        layers = thumbnailLayersForKind(kind);
    }

    if (text) layers.push({ slot: 'text', art: 'lower_third', text });
    return layers;
}

// ---- Layers someone set by hand (issue 378) ----

// Framing for the people you can stand in a shot: how big, and how far down
const THUMBNAIL_FRAMINGS = [['wide', 'Wide'], ['medium', 'Medium'], ['close', 'Close'], ['very_close', 'Very close']];
const THUMBNAIL_SUBJECT_FRAMING = {
    presenter: { wide: { scale: 0.62 }, medium: { scale: 0.85 }, close: { scale: 1.05 }, very_close: { scale: 1.5, y: 196 } },
    figure: { wide: { scale: 0.5, y: 150 }, medium: { scale: 0.62, y: 166 }, close: { scale: 0.8, y: 174 }, very_close: { scale: 1, y: 180 } },
};
const THUMBNAIL_SIDES = [['left', 'Left'], ['centre', 'Centre'], ['right', 'Right']];
const THUMBNAIL_SUBJECT_SIDE = { left: 110, centre: 160, right: 210 };
const THUMBNAIL_SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
const THUMBNAIL_PROP_SIZE = {
    small: { scale: 0.42, y: 150, x: { left: 70, centre: 160, right: 250 } },
    medium: { scale: 0.62, y: 126, x: { left: 96, centre: 160, right: 226 } },
    large: { scale: 1, x: { left: 110, centre: 160, right: 210 } },
};
const THUMBNAIL_MOVES = [['pan', 'Pan'], ['tilt', 'Tilt'], ['dolly', 'Dolly'], ['zoom', 'Zoom'], ['track', 'Track']];
// Props that fill the frame on their own and cannot be moved or sized
const THUMBNAIL_FIXED_PROPS = ['objects', 'parts'];
const THUMBNAIL_EDITOR_MAX_PROPS = 3;
const THUMBNAIL_SLOT_NAMES = { setting: 'Setting', subject: 'Subject', props: 'Prop', screen: 'Screen', text: 'On-screen text', badge: 'Badge' };

// The choice whose number is nearest to the one a layer has
function thumbnailNearest(choices, value) {
    return Object.keys(choices).reduce((best, key) => (Math.abs(choices[key] - value) < Math.abs(choices[best] - value) ? key : best));
}

// The framing, side, people and size a layer has now, named or worked out from its numbers
function thumbnailLayerChoices(layer) {
    if (layer.slot === 'subject') {
        const table = THUMBNAIL_SUBJECT_FRAMING[layer.art];
        const scales = table ? Object.fromEntries(Object.entries(table).map(([key, value]) => [key, value.scale])) : null;
        return {
            framing: scales ? (scales[layer.framing] ? layer.framing : thumbnailNearest(scales, thumbnailNumber(layer.scale, 1))) : null,
            side: THUMBNAIL_SUBJECT_SIDE[layer.side] ? layer.side : thumbnailNearest(THUMBNAIL_SUBJECT_SIDE, thumbnailNumber(layer.x, 160)),
            count: Math.max(1, Math.min(THUMBNAIL_MAX_PEOPLE, Math.round(thumbnailNumber(layer.count, 1)))),
        };
    }
    if (layer.slot === 'props') {
        const scales = Object.fromEntries(Object.entries(THUMBNAIL_PROP_SIZE).map(([key, value]) => [key, value.scale]));
        const size = scales[layer.size] ? layer.size : thumbnailNearest(scales, thumbnailNumber(layer.scale, 1));
        return {
            size,
            side: THUMBNAIL_SUBJECT_SIDE[layer.side] ? layer.side : thumbnailNearest(THUMBNAIL_PROP_SIZE[size].x, thumbnailNumber(layer.x, 160)),
        };
    }
    return {};
}

// A layer with its numbers set from the choices: swap the drawing, the framing, the side...
function thumbnailLayerWith(layer, changes, { topDown = false } = {}) {
    const next = { ...layer, ...changes };
    const { framing, side, count, size } = { ...thumbnailLayerChoices(layer), ...changes };
    for (const key of ['x', 'y', 'scale', 'framing', 'side', 'size', 'count', 'left', 'right']) delete next[key];
    if (next.slot === 'subject' && ['presenter', 'figure', 'overhead'].includes(next.art)) {
        const table = THUMBNAIL_SUBJECT_FRAMING[next.art];
        if (table) Object.assign(next, { framing: framing || 'medium' }, table[framing || 'medium']);
        if ((count || 1) > 1) next.count = count;
        else Object.assign(next, { side: side || 'centre', x: THUMBNAIL_SUBJECT_SIDE[side || 'centre'] });
    } else if (next.slot === 'props' && !THUMBNAIL_FIXED_PROPS.includes(next.art)) {
        const placing = THUMBNAIL_PROP_SIZE[size || 'large'];
        Object.assign(next, { size: size || 'large', side: side || 'centre', scale: placing.scale, x: placing.x[side || 'centre'] });
        if (placing.y) next.y = topDown ? 88 : placing.y;
    }
    return next;
}

// What a layer is called in the editor's list
function thumbnailLayerName(layer) {
    if (layer.slot === 'text' || layer.slot === 'screen') return String(layer.text || '').trim() || (layer.slot === 'text' ? 'No text' : 'Window');
    if (layer.slot === 'badge' && layer.art === 'label') return String(layer.text || '').trim() || 'No label';
    if (layer.slot === 'badge') return (THUMBNAIL_MOVES.find(([key]) => key === layer.kind) || [, 'Camera move'])[1];
    return (THUMBNAIL_ART_NAMES[layer.slot] || {})[layer.art] || THUMBNAIL_SLOT_NAMES[layer.slot];
}

// A layer drawn alone, for the editor's list and its pickers
function thumbnailSwatchLayers(layer) {
    if (layer.slot === 'setting') return [{ ...layer, hidden: false }];
    const alone = { ...layer, hidden: false };
    // Centred, so a small prop in a corner still reads
    if (layer.slot === 'props' || layer.slot === 'subject') { delete alone.x; delete alone.y; delete alone.scale; delete alone.count; }
    return [{ slot: 'setting', art: layer.slot === 'screen' ? 'screen' : 'plain' }, alone];
}

// The layers the editor lists for a shot: the ones it has, plus a hidden text,
// subject and badge to switch on, so every part of the picture is one press away
function thumbnailEditorLayers(layers, card) {
    const title = thumbnailTypedTitle(card || {});
    const list = (layers || []).map(layer => ({ ...layer }));
    const text = list.find(layer => layer.slot === 'text');
    // Text that is the shot's title follows the title, and stays off the card that shows the title underneath
    if (text && title && text.text === title && text.from_title === undefined) text.from_title = true;
    if (!list.some(layer => layer.slot === 'setting')) list.unshift({ slot: 'setting', art: 'plain' });
    if (!text) list.push({ slot: 'text', art: 'lower_third', text: title, hidden: true, ...(title ? { from_title: true } : {}) });
    if (!list.some(layer => layer.slot === 'subject')) list.push(thumbnailLayerWith({ slot: 'subject', art: 'presenter', hidden: true }, {}));
    if (!list.some(layer => layer.slot === 'badge')) {
        const kind = typeof shotKind === 'function' ? shotKind(card && card.camera_direction) : null;
        const label = kind && typeof SHOT_KIND_LABELS !== 'undefined' ? SHOT_KIND_LABELS[kind] : '';
        list.push({ slot: 'badge', art: 'label', text: label || 'Shot', hidden: true });
    }
    return list;
}

// Hand-set layers as they are drawn: hidden ones left out, and the title's
// text read from the card as it is now
function thumbnailShownLayers(layers, card, { title: withTitle = true } = {}) {
    const title = thumbnailTypedTitle(card || {});
    return layers
        .filter(layer => layer && !layer.hidden && !(layer.from_title && !withTitle))
        .map(layer => (layer.from_title && title ? { ...layer, text: title } : layer));
}

// The old settings nearest to a set of layers, for the grey still the Final Cut export carries
function thumbnailLegacyFields(layers) {
    const shown = layers.filter(layer => !layer.hidden);
    const setting = shown.find(layer => layer.slot === 'setting') || {};
    const people = shown.filter(layer => layer.slot === 'subject' && ['presenter', 'figure', 'overhead'].includes(layer.art));
    const first = people[0];
    const count = people.reduce((sum, layer) => sum + thumbnailLayerChoices(layer).count, 0);
    const text = shown.find(layer => layer.slot === 'text' && String(layer.text || '').trim());
    const move = shown.find(layer => layer.slot === 'badge' && layer.art === 'move');
    const framing = first ? thumbnailLayerChoices(first).framing : null;
    const outside = ['outdoors', 'aerial'].includes(setting.art);
    return {
        framing: shown.some(layer => layer.art === 'shoulder') ? 'ots'
            : !first && shown.some(layer => layer.art === 'hands') ? 'pov'
            : first && first.art === 'figure' ? 'wide'
            : { wide: 'wide', medium: 'medium', close: 'medium_close_up', very_close: 'close_up' }[framing] || 'medium',
        people: Math.min(THUMBNAIL_MAX_PEOPLE, count),
        background: outside ? 'exterior' : setting.art === 'studio' ? 'studio' : setting.art === 'plain' ? 'none' : 'interior',
        sky: outside,
        angle: setting.art === 'aerial' || setting.art === 'mat' || (first && first.art === 'overhead') ? 'aerial' : 'eye_level',
        move: move && ['pan', 'tilt', 'dolly', 'zoom'].includes(move.kind) ? move.kind : 'none',
        label: text ? String(text.text).trim().slice(0, 60) : null,
    };
}

// A card's layers: the ones set by hand if it has them, else its old thumbnail
// settings as layers, else a picture composed from its lines
function shotThumbnailLayers(card, options) {
    const config = card && card.placeholder_config;
    if (config && Array.isArray(config.layers)) return thumbnailShownLayers(config.layers, card, options);
    if (config) return thumbnailLayersFromConfig(config);
    return composeThumbnailLayers(card || {}, options);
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

// Your own picture (issue 329) covers the drawing, cropped to the frame like a still
function thumbnailPictureSvg(url, { label } = {}) {
    const name = label ? `role="img" aria-label="${thumbnailEscape(label)}"` : 'aria-hidden="true"';
    return `<svg class="shot-thumb shot-thumb-picture" viewBox="0 0 ${THUMBNAIL_WIDTH} ${THUMBNAIL_HEIGHT}" preserveAspectRatio="xMidYMid slice" focusable="false" ${name}><rect class="th-wall" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}"/><image href="${thumbnailEscape(url)}" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}" preserveAspectRatio="xMidYMid slice"/></svg>`;
}

function shotThumbnailSvg(card, options) {
    if (card && card.picture_url) return thumbnailPictureSvg(card.picture_url, options);
    return thumbnailSvg(shotThumbnailLayers(card, options), options);
}

if (typeof module !== 'undefined') {
    module.exports = {
        THUMBNAIL_SLOTS, THUMBNAIL_ART, thumbnailLayersForKind, thumbnailLayersFromConfig,
        shotThumbnailLayers, thumbnailSvg, shotThumbnailSvg, thumbnailPictureSvg,
        composeThumbnailLayers, thumbnailShotFacts, thumbnailPropsIn, THUMBNAIL_PROP_WORDS,
        THUMBNAIL_ART_NAMES, thumbnailArtList,
        thumbnailEditorLayers, thumbnailShownLayers, thumbnailLayerWith, thumbnailLayerChoices, thumbnailLayerName,
        thumbnailSwatchLayers, thumbnailLegacyFields,
    };
}
