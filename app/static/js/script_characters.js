// Characters found in the script (issues 328 and 355). The same rules as
// app/services/script_characters.py; both are tested against
// tests/fixtures/script_characters.json, so change them together.
//   @NAME at the start of a line is a speaker, and the lines under it up to a
//   blank line are what they say; @Name inside a line is a mention.
//   In the Film style a name in capitals in an action line is a character.
//   KEV, Kev and @KEV (V.O.) are one character.

const NOT_PEOPLE = new Set([
    'INT', 'EXT', 'I/E', 'V.O', 'O.S', 'O.C', "CONT'D", 'CONTD', 'CUT', 'CUT TO', 'FADE', 'FADE IN', 'FADE OUT',
    'FADE TO', 'DISSOLVE', 'DISSOLVE TO', 'SMASH', 'MATCH', 'SUPER', 'TITLE', 'CLOSE', 'CLOSE ON', 'CLOSE UP', 'WIDE',
    'POV', 'INSERT', 'BACK', 'BACK TO', 'CONTINUOUS', 'LATER', 'MOMENTS LATER', 'DAY', 'NIGHT', 'MORNING',
    'EVENING', 'DAWN', 'DUSK', 'THE END', 'END', 'OK', 'OKAY', 'TV', 'DIY', 'LED', 'LEDS', 'USB', 'GPIO', 'PWM',
    'PLA', 'PETG', 'PCB', 'CPU', 'GPU', 'API', 'URL', 'HDMI', 'WIFI', 'WI-FI', 'UART', 'ADC', 'DAC', 'SPI',
    'LCD', 'OLED', 'RGB', 'AI', 'CAD', 'CNC', 'NOTE', 'TODO', 'B-ROLL', 'SCREEN', 'TOP DOWN', 'TALKING HEAD',
]);

const CHARACTER_CUE = /^@([^(,\n]+)/;
const CHARACTER_MENTION = /(?<![A-Za-z0-9.])@([A-Za-z][A-Za-z0-9_'-]*)/g;
const CAPS_RUN = /(?<![A-Za-z0-9])([A-Z][A-Z'.-]*[A-Z](?: [A-Z][A-Z'.-]*[A-Z])*)(?![A-Za-z0-9])/g;

// The form names are matched in: capitals, no bracketed extension, single spaces
function characterKey(name) {
    return String(name || '').replace(/\([^)]*\)/g, ' ').replace(/[^A-Za-z0-9' -]/g, ' ')
        .toUpperCase().split(/\s+/).filter(Boolean).join(' ').replace(/^[ '-]+|[ '-]+$/g, '');
}

// "SECURITY GUARD" -> "Security Guard", "O'BRIEN" -> "O'Brien"
function characterDisplayName(key) {
    return String(key).replace(/[A-Za-z]+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

function escapeForRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isActionLine(line) {
    return !(/^(@|!|#|\/\/|>>|\()/.test(line) || line === '---');
}

function mostlyCapitals(line) {
    const words = line.match(/[A-Za-z][A-Za-z'-]*/g) || [];
    if (words.length < 4) return false;
    return words.filter(w => w === w.toUpperCase()).length / words.length >= 0.7;
}

// The characters a script names, in the order they first appear:
// [{ key, name, speaks, shots: [shot indexes], words }]
function findCharacters(markdown, { actionCapitals = true, known = [] } = {}) {
    const found = new Map();
    const knownKeys = new Set(known.map(characterKey).filter(Boolean));
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const note = (key, shot) => {
        if (!key) return null;
        if (!found.has(key)) found.set(key, { key, name: characterDisplayName(key), speaks: false, shots: new Set(), words: 0 });
        if (shot !== null) found.get(key).shots.add(shot);
        return found.get(key);
    };
    const cueKeys = new Set(lines.map(l => l.trim().match(CHARACTER_CUE)).filter(Boolean).map(m => characterKey(m[1])));

    let shot = null;
    let speaker = null;
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) { speaker = null; continue; }
        if (line.startsWith('!') && line.length > 1) {
            shot = shot === null ? 0 : shot + 1;
            speaker = null;
            continue;
        }
        if (/^(###|---|>>)/.test(line)) { speaker = null; continue; }
        if (line.startsWith('//') || line.startsWith('##')) continue;
        const cue = line.match(CHARACTER_CUE);
        if (cue) {
            speaker = note(characterKey(cue[1]), shot);
            if (speaker) speaker.speaks = true;
            continue;
        }
        if (speaker) {
            if (!/^\(.*\)$/.test(line)) speaker.words += line.split(/\s+/).length;
            continue;
        }
        for (const mention of line.matchAll(CHARACTER_MENTION)) note(characterKey(mention[1]), shot);
        if (!isActionLine(line)) continue;
        if (actionCapitals && !mostlyCapitals(line)) {
            for (const run of line.matchAll(CAPS_RUN)) {
                const key = characterKey(run[1]);
                const letters = key.replace(/[^A-Z]/g, '').length;
                if (!key || NOT_PEOPLE.has(key) || key.split(' ').some(word => NOT_PEOPLE.has(word))) continue;
                if (letters <= 3 && !cueKeys.has(key) && !knownKeys.has(key)) continue;
                note(key, shot);
            }
        }
        // A name already found counts in any case for which shots it is in: "Mara steps out"
        if (shot !== null) {
            const upper = line.toUpperCase();
            for (const character of found.values()) {
                if (!character.shots.has(shot)
                    && new RegExp(`(?<![A-Z0-9])${escapeForRegExp(character.key)}(?![A-Z0-9])`).test(upper)) {
                    character.shots.add(shot);
                }
            }
        }
    }
    return [...found.values()].map(c => ({ ...c, shots: [...c.shots].sort((a, b) => a - b) }));
}

if (typeof module !== 'undefined') {
    module.exports = { NOT_PEOPLE, characterKey, characterDisplayName, findCharacters };
}
