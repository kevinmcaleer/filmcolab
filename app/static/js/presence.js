// Who's here: the circles in the project's top bar and their menu (issue #586).
// The server sends everyone in the project, one entry per open device
// (app/services/presence.py); this turns that list into words and circles.

const PRESENCE_MAX_CIRCLES = 4;

// A short name for this device, as people would say it
function deviceLabel(userAgent = '', maxTouchPoints = 0) {
    const ua = String(userAgent);
    if (/iPhone|iPod/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'iPad';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
    if (/CrOS/.test(ua)) return 'Chromebook';
    if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
    if (/Windows/.test(ua)) return 'Windows PC';
    if (/Linux/.test(ua)) return 'Linux PC';
    return 'Browser';
}

function isPhoneDevice(device) {
    return device === 'iPhone' || device === 'Android phone';
}

// "a Mac", "an iPhone", "an Android phone"
function withArticle(word) {
    return `${/^[aeiouAEIOU]/.test(word) ? 'an' : 'a'} ${word}`;
}

// The person behind `you`'s own session, so your other devices say "You"
function selfOf(people, you) {
    return people.find(p => p.session_id === you) || null;
}

function isYours(person, people, you) {
    const me = selfOf(people, you);
    return Boolean(me && person.user_id === me.user_id);
}

// "You, on this Mac", "You, on an iPhone", or the person's name
function personName(person, people, you) {
    const device = person.device || 'another device';
    if (person.session_id === you) return person.device ? `You, on this ${device}` : 'You';
    if (isYours(person, people, you)) return `You, on ${person.device ? withArticle(device) : device}`;
    return person.name;
}

const PRESENCE_VIEW_WORDS = { script: 'the script', storyboard: 'the storyboard' };

// "Editing the script", "Viewing the storyboard", "Viewing"
function personDoing(person) {
    const verb = person.mode === 'editing' ? 'Editing' : 'Viewing';
    const where = PRESENCE_VIEW_WORDS[person.view];
    return where ? `${verb} ${where}` : verb;
}

// You first, then everyone else in the order they arrived
function orderPeople(people, you) {
    const me = people.filter(p => p.session_id === you);
    return [...me, ...people.filter(p => p.session_id !== you)];
}

// The circles to draw and how many more there are
function presenceStack(people, you, max = PRESENCE_MAX_CIRCLES) {
    const ordered = orderPeople(people, you);
    const shown = ordered.length > max ? ordered.slice(0, max - 1) : ordered;
    return { shown, more: ordered.length - shown.length };
}

// Shown only with company: alone, the bar stays as it was
function presenceIsShown(people) {
    return people.length > 1;
}

// For the button's aria-label: "3 here: you on this Mac, you on an iPhone, Sam Jones editing"
function presenceSummary(people, you) {
    const parts = orderPeople(people, you).map(p => {
        const name = personName(p, people, you).replace(/^You,?/, 'you');
        return `${name} ${p.mode === 'editing' ? 'editing' : 'viewing'}`;
    });
    return `${people.length} here: ${parts.join(', ')}`;
}

// One circle: initials on the person's colour, dashed when they can only
// view, and a phone mark on a phone
function presenceCircle(doc, person, { size = '' } = {}) {
    const circle = doc.createElement('span');
    circle.className = `presence-circle is-colour-${(person.colour % 8) + 1}${person.can_edit ? '' : ' is-viewer'}${size ? ` is-${size}` : ''}`;
    circle.textContent = person.initials || '?';
    circle.setAttribute('aria-hidden', 'true');
    if (isPhoneDevice(person.device)) {
        const phone = doc.createElement('i');
        phone.className = 'bi bi-phone presence-device';
        circle.appendChild(phone);
    }
    return circle;
}

// In the button, the initials and counts are drawn by CSS from data-text:
// the button's visible text is then only "3 here", which its accessible
// name starts with (axe's label-content-name-mismatch)
function drawnText(circle) {
    const label = circle.firstChild;
    if (label && label.nodeType === 3) {
        circle.dataset.text = label.textContent;
        label.remove();
    }
    return circle;
}

// Fills the top bar's #presence: a button with the circles and its menu.
// `onGoTo(person)`, when given, adds "Go to" for others in the script.
function renderPresence(container, people, you, { onGoTo = null } = {}) {
    if (!container) return;
    const doc = container.ownerDocument;
    container.hidden = !presenceIsShown(people);
    const button = container.querySelector('.presence-button');
    const menu = container.querySelector('.presence-menu');
    if (container.hidden || !button || !menu) return;

    const { shown, more } = presenceStack(people, you);
    const circles = doc.createElement('span');
    circles.className = 'presence-circles';
    shown.forEach(p => circles.appendChild(drawnText(presenceCircle(doc, p))));
    if (more) {
        const extra = doc.createElement('span');
        extra.className = 'presence-circle is-more';
        extra.dataset.text = `+${more}`;
        extra.setAttribute('aria-hidden', 'true');
        circles.appendChild(extra);
    }
    const count = doc.createElement('span');
    count.className = 'presence-count';
    count.textContent = `${people.length} here`;
    // On a phone only the first circle shows, and the others are a count
    const others = doc.createElement('span');
    others.className = 'presence-others';
    others.dataset.text = `+${people.length - 1}`;
    others.setAttribute('aria-hidden', 'true');
    button.replaceChildren(circles, count, others);
    button.setAttribute('aria-label', presenceSummary(people, you));

    const heading = doc.createElement('li');
    heading.className = 'dropdown-header';
    heading.textContent = 'In this project now';
    const items = orderPeople(people, you).map(p => {
        const item = doc.createElement('li');
        item.className = 'presence-person';
        const text = doc.createElement('span');
        text.className = 'presence-person-text';
        const name = doc.createElement('span');
        name.className = 'presence-person-name';
        name.textContent = personName(p, people, you);
        const doing = doc.createElement('span');
        doing.className = 'presence-person-doing';
        doing.textContent = personDoing(p);
        text.append(name, doing);
        item.append(presenceCircle(doc, p, { size: 'large' }), text);
        if (onGoTo && p.session_id !== you && p.can_edit && Array.isArray(p.caret)) {
            const go = doc.createElement('button');
            go.type = 'button';
            go.className = 'btn btn-link presence-go';
            go.textContent = 'Go to';
            go.setAttribute('aria-label', `Go to ${personName(p, people, you)} in the script`);
            go.addEventListener('click', () => onGoTo(p));
            item.appendChild(go);
        }
        return item;
    });
    menu.replaceChildren(heading, ...items);
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        PRESENCE_MAX_CIRCLES, deviceLabel, personName, personDoing, orderPeople, presenceStack,
        presenceIsShown, presenceSummary, renderPresence,
    };
}
