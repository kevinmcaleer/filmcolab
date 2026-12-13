// Shot kinds (issue 325): what a "!" line asks for, as one of a fixed list.
// The same rules as app/services/shot_kinds.py; both are tested against
// tests/fixtures/shot_kinds.json, so change them together.

// Kind id and the label people see, in the order the Shot type list shows them
const SHOT_KIND_LABELS = {
    talking_head: 'Talking head',
    screen_recording: 'Screen recording',
    broll: 'B-roll',
    top_down: 'Top-down',
    wide: 'Wide',
    medium: 'Medium',
    medium_close: 'Medium close-up',
    close: 'Close-up',
    extreme_close: 'Extreme close-up',
    ots: 'Over the shoulder',
    two_shot: 'Two shot',
    pov: 'Point of view',
    high_angle: 'High angle',
    low_angle: 'Low angle',
    aerial: 'Aerial',
};

// A creator's setups, matched as whole words before any film framing
const CREATOR_SHOT_KINDS = [
    ['talking_head', ['TALKING HEAD', 'TALKING-HEAD', 'TO CAMERA', 'PIECE TO CAMERA', 'PTC', 'A-ROLL', 'A ROLL', 'AROLL']],
    ['screen_recording', ['SCREEN', 'SCREENCAST', 'SCREEN CAPTURE', 'SCREEN RECORDING', 'DESKTOP']],
    ['broll', ['B-ROLL', 'B ROLL', 'BROLL', 'CUTAWAY', 'CUT AWAY']],
    ['top_down', ['TOP DOWN', 'TOP-DOWN', 'TOPDOWN', 'FLAT LAY', 'FLATLAY']],
];

function hasShotWord(direction, term) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`).test(direction);
}

// The kind of shot a camera direction names, or null when it names none
function shotKind(cameraDirection) {
    const d = String(cameraDirection || '').toUpperCase().trim();
    if (!d) return null;
    for (const [kind, terms] of CREATOR_SHOT_KINDS) {
        if (terms.some(term => hasShotWord(d, term))) return kind;
    }
    const has = terms => terms.some(term => d.includes(term));
    if (has(['WIDE', 'WS', 'ESTABLISHING', 'MASTER', 'FULL'])) return 'wide';
    if (d.includes('MCU')) return 'medium_close';
    if (has(['CLOSE UP', 'CLOSEUP', 'CU', 'CLOSE-UP', 'CLOSE ON', 'CLOSE SHOT'])) {
        return has(['EXTREME', 'ECU', 'XCU']) ? 'extreme_close' : 'close';
    }
    if (has(['MEDIUM', 'MS', 'MID'])) return d.includes('CLOSE') ? 'medium_close' : 'medium';
    if (has(['OTS', 'OVER THE SHOULDER', 'OVER-THE-SHOULDER'])) return 'ots';
    if (has(['TWO SHOT', 'TWO-SHOT', '2-SHOT', '2 SHOT'])) return 'two_shot';
    if (has(['POV', 'POINT OF VIEW'])) return 'pov';
    if (has(['HIGH', 'BIRD', 'OVERHEAD', 'TOP'])) return 'high_angle';
    if (has(['LOW', 'WORM', 'GROUND'])) return 'low_angle';
    if (has(['AERIAL', 'DRONE', 'HELICOPTER'])) return 'aerial';
    return null;
}

// "Talking head" for "! TALKING HEAD", or null
function shotKindLabel(cameraDirection) {
    const kind = shotKind(cameraDirection);
    return kind ? SHOT_KIND_LABELS[kind] : null;
}

// One-line cues inside a shot: "// B-roll: soldering", "// On screen: Parts"
// and "// Slide: What you need", the slide that is up from there (issue 449)
const SHOT_CUE_LINE = /^\/\/\s*(b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:\s*(.*)$/i;

function shotCueKind(word) {
    if (/^b/i.test(word)) return 'broll';
    return /^slide$/i.test(word) ? 'slide' : 'on_screen';
}

function shotCues(markdown) {
    return String(markdown || '').split('\n').map(line => {
        const match = line.trim().match(SHOT_CUE_LINE);
        if (!match || !match[2].trim()) return null;
        return { kind: shotCueKind(match[1]), text: match[2].trim() };
    }).filter(Boolean);
}

if (typeof module !== 'undefined') {
    module.exports = { SHOT_KIND_LABELS, shotKind, shotKindLabel, shotCues };
}
