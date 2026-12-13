// The script beside a cut (issue #434), on the members' cut page only.
//
//   const pane = createCutScript(container, player, { load, chapters });
//   await pane.load();
//
// Each scene of the project is a block: its heading, then each shot with its
// storyboard picture and its lines. The block of the scene under the playhead
// is highlighted and scrolled into view as the cut plays, using the cut's
// chapters (cut_chapters.js). Pressing a scene's heading seeks the cut to the
// start of that scene. Scenes and chapters meet by card id, so a renamed
// heading still lines up.

// "INT. LAB - DAY": a scene's heading as it reads in the script
function sceneHeading(scene) {
    return scene.title || 'Untitled scene';
}

// The lines a shot says or shows, without the markdown markers the script uses
function shotLines(shot) {
    const text = shot.markdown_content || shot.dialogue || '';
    return text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('!') && !line.startsWith('## '));
}

function lineClass(line) {
    if (line.startsWith('@')) return 'cut-script-character';
    if (line.startsWith('//')) return 'cut-script-cue';
    return 'cut-script-line';
}

function shotBlock(shot) {
    const item = document.createElement('li');
    item.className = 'cut-script-shot';
    const picture = document.createElement('div');
    picture.className = 'cut-script-picture';
    if (typeof shotThumbnailSvg === 'function') picture.innerHTML = shotThumbnailSvg(shot, { title: false });
    const body = document.createElement('div');
    body.className = 'cut-script-shot-body';
    const name = document.createElement('p');
    name.className = 'cut-script-shot-name';
    name.textContent = [shot.camera_direction, shot.title].filter(Boolean).join(' · ') || 'Shot';
    body.append(name);
    for (const line of shotLines(shot)) {
        const p = document.createElement('p');
        p.className = lineClass(line);
        p.textContent = line;
        body.append(p);
    }
    item.append(picture, body);
    return item;
}

function sceneBlock(scene, index, onSeek) {
    const block = document.createElement('section');
    block.className = `cut-script-scene scene-colour-${(index % 8) + 1}`;
    block.dataset.cardId = scene.id;
    const heading = document.createElement('button');
    heading.type = 'button';
    heading.className = 'cut-script-heading';
    heading.textContent = sceneHeading(scene);
    heading.title = 'Play the cut from this scene';
    heading.addEventListener('click', () => onSeek(scene.id));
    const shots = document.createElement('ol');
    shots.className = 'cut-script-shots';
    shots.setAttribute('aria-label', `Shots in ${sceneHeading(scene)}`);
    shots.append(...(scene.shots || []).map(shotBlock));
    block.append(heading, shots);
    return block;
}

function createCutScript(container, player, { load: loadScenes, chapters }) {
    container.classList.add('cut-script');
    container.innerHTML = `
        <p class="cut-script-empty" hidden>This project has no scenes yet. Write the script and its scenes show here.</p>
        <div class="cut-script-scenes" tabindex="0" aria-label="Script, following the cut"></div>`;
    // A pane opened later starts at the scene under the playhead
    new MutationObserver(() => { if (!container.hidden) { current = null; follow(player.frame); } })
        .observe(container, { attributes: true, attributeFilter: ['hidden'] });
    const els = {
        empty: container.querySelector('.cut-script-empty'),
        scenes: container.querySelector('.cut-script-scenes'),
    };
    let current = null;

    function seekToScene(cardId) {
        const chapter = chapters().find((c) => c.card_id === cardId);
        if (!chapter) return;
        player.seekToFrame(chapter.start_frame);
    }

    function follow(frame) {
        const chapter = chapterAt(chapters(), frame);
        const id = chapter ? String(chapter.card_id) : null;
        if (id === current) return;
        current = id;
        for (const block of els.scenes.children) {
            const on = block.dataset.cardId === id;
            block.classList.toggle('is-current', on);
            if (on) {
                block.setAttribute('aria-current', 'true');
                // Only the pane scrolls, never the page
                els.scenes.scrollTo?.({ top: block.offsetTop, behavior: 'smooth' });
            } else {
                block.removeAttribute('aria-current');
            }
        }
    }

    async function load() {
        const result = await loadScenes();
        const scenes = result.scenes || [];
        els.empty.hidden = scenes.length > 0;
        els.scenes.hidden = scenes.length === 0;
        els.scenes.replaceChildren(...scenes.map((scene, index) => sceneBlock(scene, index, seekToScene)));
        current = null;
        follow(player.frame);
        return scenes;
    }

    player.on('frame', follow);
    return { load, follow, seekToScene, get current() { return current; } };
}
