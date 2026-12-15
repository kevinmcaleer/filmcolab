// Live typing on this device (issue #589): the same operations as the server,
// and the client that keeps one edit in flight
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
    otFromSplice, otFromTexts, otApply, otCompose, otTransform, otTransformIndex, otIsNoop, LiveScript,
} = require('../../app/static/js/script_ot.js');

// A tiny random generator, so failures repeat
function rng(seed) {
    let s = seed;
    return () => {
        s = (s * 1103515245 + 12345) % 2147483648;
        return s / 2147483648;
    };
}

function randomEdit(next, text) {
    const at = Math.floor(next() * (text.length + 1));
    const removed = Math.min(text.length - at, Math.floor(next() * 4));
    const inserted = 'ab \n#'.slice(0, Math.floor(next() * 4));
    return otFromSplice(text.length, at, removed, inserted);
}

describe('operations', () => {
    test('match the server for a splice', () => {
        // The same parts app/services/script_ot.py gives for this splice
        assert.deepEqual(otFromSplice(10, 2, 3, 'xy'), [2, 'xy', -3, 5]);
        assert.deepEqual(otFromSplice(4, 4, 0, '!'), [4, '!']);
    });

    test('one splice between two texts', () => {
        assert.deepEqual(otFromTexts('hello world', 'hello brave world'), [6, 'brave ', 5]);
        assert.ok(otIsNoop(otFromTexts('same', 'same')));
    });

    test('apply refuses an edit for another text', () => {
        assert.throws(() => otApply('abc', [5]));
    });

    test('compose is the same as one after the other', () => {
        const next = rng(7);
        for (let i = 0; i < 200; i++) {
            const text = 'the quick brown fox'.slice(0, Math.floor(next() * 19));
            const a = randomEdit(next, text);
            const b = randomEdit(next, otApply(text, a));
            assert.equal(otApply(text, otCompose(a, b)), otApply(otApply(text, a), b));
        }
    });

    test('transform ends the same either way and keeps both people\'s words', () => {
        const next = rng(11);
        for (let i = 0; i < 300; i++) {
            const text = 'abc def\nghi'.slice(0, Math.floor(next() * 12));
            const a = randomEdit(next, text);
            const b = randomEdit(next, text);
            const [a2, b2] = otTransform(a, b);
            const merged = otApply(otApply(text, a), b2);
            assert.equal(merged, otApply(otApply(text, b), a2));
            for (const part of [...a, ...b]) {
                if (typeof part === 'string') assert.ok(merged.includes(part));
            }
        }
    });

    test('a caret moves through an edit', () => {
        assert.equal(otTransformIndex(5, otFromSplice(10, 0, 0, 'abc')), 8);
        assert.equal(otTransformIndex(5, otFromSplice(10, 5, 0, 'abc')), 8);
        assert.equal(otTransformIndex(5, otFromSplice(10, 5, 0, 'abc'), true), 5);
        assert.equal(otTransformIndex(5, otFromSplice(10, 2, 6, '')), 2);
    });
});

// A pretend room that works like app/services/script_ot.py's ScriptRoom
class FakeRoom {
    constructor(text) {
        this.text = text;
        this.log = [];
        this.origins = [];
        this.devices = [];
        this.queue = [];
    }

    join(text) {
        const device = { inbox: [], online: true };
        device.client = new LiveScript({
            send: (message) => this.queue.push({ from: device, message }),
            apply: () => {},
        });
        device.client.start(this.text, this.log.length, 'room');
        this.devices.push(device);
        return device;
    }

    // Takes the next edit sent to the room, as the server does
    step() {
        const { from, message } = this.queue.shift();
        // The same edit sent again after a reconnect is not applied twice
        if (this.origins.some(o => o.client === message.client && o.id === message.id)) return;
        let op = message.ops;
        for (const done of this.log.slice(message.base)) [op] = otTransform(op, done);
        this.text = otApply(this.text, op);
        this.log.push(op);
        this.origins.push({ client: message.client, id: message.id });
        const version = this.log.length;
        if (from.online) from.inbox.push({ type: 'edit_ack', id: message.id, version });
        for (const device of this.devices) {
            if (device !== from && device.online) {
                device.inbox.push({ type: 'edit', ops: op, version, client: message.client, id: message.id });
            }
        }
    }

    // The line drops: what was on its way to the device is lost, and so,
    // sometimes, is what it had sent
    drop(device, loseSent) {
        device.online = false;
        device.inbox = [];
        if (loseSent) this.queue = this.queue.filter(item => item.from !== device);
        device.client.offline();
    }

    // Back on: the room sends the edits made since the device's version
    reconnect(device) {
        device.online = true;
        const { base } = device.client.openMessage();
        const edits = this.log.slice(base).map((ops, i) => ({ ops, ...this.origins[base + i] }));
        device.client.catchup(edits, base);
    }

    // A device reads one message from the room
    deliver(device) {
        const message = device.inbox.shift();
        if (message.type === 'edit_ack') device.client.ack(message.id, message.version);
        else device.client.remote(message.ops, message.version, message);
    }
}

describe('LiveScript', () => {
    test('sends one edit at a time and gathers typing meanwhile', () => {
        const sent = [];
        const client = new LiveScript({ send: (m) => sent.push(m), apply: () => {} });
        client.start('abc', 4);
        client.local('abcd');
        client.local('abcde');
        client.local('xabcde');
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0], { type: 'edit', base: 4, ops: [3, 'd'], id: 1, client: client.clientId });
        client.ack(1, 5);
        assert.deepEqual(sent[1], { type: 'edit', base: 5, ops: ['x', 4, 'e'], id: 2, client: client.clientId });
        client.ack(2, 6);
        assert.equal(client.unsent, false);
    });

    test('an edit from someone else is shifted past your own in flight', () => {
        const applied = [];
        const client = new LiveScript({ send: () => {}, apply: (op) => applied.push(op) });
        client.start('hello', 0);
        client.local('hello!');            // in flight
        client.remote(['>> ', 5], 1);      // someone typed at the start
        assert.equal(client.text, '>> hello!');
        assert.deepEqual(applied, [['>> ', 6]]);
        assert.equal(client.version, 1);
    });

    test('does nothing until the room has sent the script', () => {
        const sent = [];
        const client = new LiveScript({ send: (m) => sent.push(m), apply: () => {} });
        client.local('typing');
        client.remote(['x'], 1);
        assert.deepEqual(sent, []);
        assert.equal(client.live, false);
    });

    test('typing offline waits, then goes out on catching up', () => {
        const sent = [];
        const client = new LiveScript({ send: (m) => sent.push(m), apply: () => {} });
        client.start('abc', 3, 'e1');
        client.offline();
        client.local('abcd');
        client.local('abcde');
        assert.deepEqual(sent, []);
        assert.equal(client.active, true);
        assert.equal(client.live, false);
        assert.deepEqual(client.openMessage(), { type: 'script_open', base: 3, epoch: 'e1' });
        // Someone typed at the start meanwhile
        client.catchup([{ ops: ['>', 3], client: 'other', id: 1 }], 3);
        assert.equal(client.text, '>abcde');
        assert.deepEqual(sent, [{ type: 'edit', base: 4, ops: [4, 'de'], id: 1, client: client.clientId }]);
    });

    test('an edit that arrived before the line dropped is acknowledged by the catch-up', () => {
        const sent = [];
        const client = new LiveScript({ send: (m) => sent.push(m), apply: () => {} });
        client.start('abc', 0, 'e1');
        client.local('abcd');
        client.offline();
        client.local('abcde');
        client.catchup([{ ops: [3, 'd'], client: client.clientId, id: 1 }], 0);
        assert.equal(client.version, 1);
        assert.equal(client.confirmed, 'abcd');
        assert.deepEqual(sent[1], { type: 'edit', base: 1, ops: [4, 'e'], id: 2, client: client.clientId });
    });

    test('an edit lost with the line is sent again', () => {
        const sent = [];
        const client = new LiveScript({ send: (m) => sent.push(m), apply: () => {} });
        client.start('abc', 0, 'e1');
        client.local('abcd');
        client.offline();
        client.catchup([], 0);
        assert.deepEqual(sent[1], sent[0]);
    });

    test('a first open asks for the whole script', () => {
        const client = new LiveScript({ send: () => {}, apply: () => {} });
        assert.deepEqual(client.openMessage(), { type: 'script_open' });
        client.start('abc', 0);
        assert.deepEqual(client.openMessage(), { type: 'script_open' });
    });

    test('all saved once the server stores the version your typing landed in', () => {
        const client = new LiveScript({ send: () => {}, apply: () => {} });
        client.start('abc', 0, 'e1');
        assert.equal(client.allSaved, true);
        client.local('abcd');
        assert.equal(client.allSaved, false);
        client.ack(1, 1);
        assert.equal(client.allSaved, false);
        client.remote(['x', 4], 2);
        client.saved(1);
        assert.equal(client.allSaved, true);
        assert.deepEqual(client.unsentEdit(), null);
    });

    test('unsent typing is one edit on the room\'s text', () => {
        const client = new LiveScript({ send: () => {}, apply: () => {} });
        client.start('abc', 0, 'e1');
        client.local('abcd');
        client.local('abcde');
        assert.equal(otApply(client.confirmed, client.unsentEdit()), 'abcde');
    });

    test('an old ack is ignored', () => {
        const client = new LiveScript({ send: () => {}, apply: () => {} });
        client.start('a', 0);
        client.local('ab');
        client.ack(99, 5);
        assert.equal(client.version, 0);
        assert.equal(client.unsent, true);
    });

    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        test(`three devices typing at once all end with the room's text (run ${seed})`, () => {
            const next = rng(seed);
            const room = new FakeRoom('### INTRO\n! SHOT\nHello.\n');
            const devices = [room.join(), room.join(), room.join()];
            for (let i = 0; i < 120; i++) {
                const roll = next();
                const device = devices[Math.floor(next() * devices.length)];
                if (roll < 0.4) {
                    device.client.local(otApply(device.client.text, randomEdit(next, device.client.text)));
                } else if (roll < 0.7 && room.queue.length) {
                    room.step();
                } else if (device.inbox.length) {
                    room.deliver(device);
                }
            }
            // Let everything arrive
            while (room.queue.length || devices.some(d => d.inbox.length)) {
                while (room.queue.length) room.step();
                for (const device of devices) while (device.inbox.length) room.deliver(device);
            }
            for (const device of devices) assert.equal(device.client.text, room.text);
        });
    }

    for (const seed of [11, 12, 13, 14, 15, 16]) {
        test(`devices dropping off and coming back all end with the room's text (run ${seed})`, () => {
            const next = rng(seed);
            const room = new FakeRoom('### INTRO\n! SHOT\nHello.\n');
            const devices = [room.join(), room.join(), room.join()];
            for (let i = 0; i < 160; i++) {
                const roll = next();
                const device = devices[Math.floor(next() * devices.length)];
                if (roll < 0.35) {
                    device.client.local(otApply(device.client.text, randomEdit(next, device.client.text)));
                } else if (roll < 0.6 && room.queue.length) {
                    room.step();
                } else if (roll < 0.68) {
                    if (device.online) room.drop(device, next() < 0.5);
                    else room.reconnect(device);
                } else if (device.inbox.length) {
                    room.deliver(device);
                }
            }
            for (const device of devices) if (!device.online) room.reconnect(device);
            while (room.queue.length || devices.some(d => d.inbox.length)) {
                while (room.queue.length) room.step();
                for (const device of devices) while (device.inbox.length) room.deliver(device);
            }
            for (const device of devices) {
                assert.equal(device.client.text, room.text);
                assert.equal(device.client.unsent, false);
            }
        });
    }
});
