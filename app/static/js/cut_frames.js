// Frames from a cut (issue #443): "Use this frame" under the player puts the
// picture at the playhead on the shot it falls in, downloads it at full size
// as a starting point for the YouTube thumbnail, or fills every shot that has
// no picture of its own. A picture already on a shot is only replaced after
// asking. Needs apiRequest, askConfirm, getAuthToken and showFlashMessage.

function frameToolsApi(cutId) {
    return {
        shotAt: (frame) => apiRequest(`/api/cuts/${cutId}/shot-at?frame=${frame}`),
        toShot: (frame, replace) => apiRequest(`/api/cuts/${cutId}/frames/${frame}/shot`, {
            method: 'POST', body: JSON.stringify({ replace }),
        }),
        fillPreview: () => apiRequest(`/api/cuts/${cutId}/fill-pictures`),
        fill: (cardIds) => apiRequest(`/api/cuts/${cutId}/fill-pictures`, {
            method: 'POST', body: JSON.stringify({ card_ids: cardIds }),
        }),
        frameUrl: (frame) => `/api/cuts/${cutId}/frames/${frame}.jpg`,
    };
}

// "Wave, Parts and 3 more"
function shotNamesText(shots, shown = 4) {
    const names = shots.slice(0, shown).map(shot => shot.title);
    const more = shots.length - names.length;
    if (more > 0) return `${names.join(', ')} and ${more} more`;
    if (names.length < 2) return names.join('');
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function createFrameTools(container, player, api, { canEdit = false, cutTitle = 'Cut' } = {}) {
    container.innerHTML = `
        <button type="button" class="btn btn-light cut-frame-button" aria-expanded="false" aria-haspopup="true">
            <i class="bi bi-image" aria-hidden="true"></i> Use this frame
        </button>
        <ul class="cut-frame-menu" hidden></ul>`;
    const button = container.querySelector('.cut-frame-button');
    const menu = container.querySelector('.cut-frame-menu');
    let busy = false;

    function close() {
        menu.hidden = true;
        button.setAttribute('aria-expanded', 'false');
    }

    function item(label, icon, action) {
        const li = document.createElement('li');
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.className = 'cut-frame-choice';
        choice.innerHTML = `<i class="bi bi-${icon}" aria-hidden="true"></i> `;
        choice.append(label);
        choice.addEventListener('click', () => { close(); action(); });
        li.append(choice);
        return li;
    }

    async function open() {
        player.pause();
        const frame = player.frame;
        const shot = canEdit ? await api.shotAt(frame).catch(() => null) : null;
        const items = [];
        if (shot) {
            const label = shot.has_picture ? `Replace the picture on "${shot.title}"` : `Put on "${shot.title}"`;
            items.push(item(label, 'card-image', () => putOnShot(frame, shot)));
        }
        items.push(item('Download this frame', 'download', () => downloadFrame(frame)));
        if (canEdit) items.push(item('Fill shot pictures from this cut…', 'images', fillShots));
        menu.replaceChildren(...items);
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        menu.querySelector('button')?.focus();
    }

    async function putOnShot(frame, shot) {
        if (shot.has_picture) {
            const sure = await askConfirm({
                title: `Replace the picture on "${shot.title}"?`,
                body: 'The picture it has now goes, and this frame takes its place.',
                confirmLabel: 'Replace',
            });
            if (!sure) return null;
        }
        return run(async () => {
            await api.toShot(frame, shot.has_picture);
            showFlashMessage(`This frame is now the picture on "${shot.title}".`, 'success');
        }, "Couldn't use the frame.");
    }

    async function downloadFrame(frame) {
        return run(async () => {
            const response = await fetch(api.frameUrl(frame), { headers: { Authorization: `Bearer ${getAuthToken() || ''}` } });
            if (!response.ok) {
                let detail = 'Try again.';
                try { detail = (await response.json()).detail || detail; } catch (error) { /* not JSON */ }
                throw new Error(detail);
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = `${cutTitle} frame ${frame}.jpg`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
        }, "Couldn't download the frame.");
    }

    async function fillShots() {
        let shots;
        try {
            shots = await api.fillPreview();
        } catch (error) {
            showFlashMessage(`Couldn't work out which shots to fill. ${error.message}`, 'danger');
            return null;
        }
        if (!shots.length) {
            showFlashMessage('Every shot in a scene marked on this cut already has a picture. Mark more chapters to fill more.', 'info');
            return null;
        }
        const count = shots.length === 1 ? '1 shot' : `${shots.length} shots`;
        const sure = await askConfirm({
            title: `Fill ${count} from this cut?`,
            body: `${shotNamesText(shots)} get the frame from the middle of their part of the cut. Shots with their own picture, and scenes not marked on the cut, are left alone.`,
            confirmLabel: 'Fill',
            danger: false,
        });
        if (!sure) return null;
        return run(async () => {
            const result = await api.fill(shots.map(shot => shot.card_id));
            const filled = result.filled.length === 1 ? '1 shot' : `${result.filled.length} shots`;
            const failed = result.failed.length ? ` ${result.failed.length} couldn't be done.` : '';
            showFlashMessage(`Filled ${filled} from this cut.${failed}`, result.failed.length ? 'warning' : 'success');
        }, "Couldn't fill the shots.");
    }

    async function run(work, failure) {
        if (busy) return null;
        busy = true;
        try {
            await work();
        } catch (error) {
            showFlashMessage(`${failure} ${error.message}`, 'danger');
        } finally {
            busy = false;
        }
        return null;
    }

    button.addEventListener('click', () => (menu.hidden ? open() : close()));
    menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
            button.focus();
        }
    });
    document.addEventListener('click', (event) => {
        if (!container.contains(event.target)) close();
    });

    return { open, close, putOnShot, downloadFrame, fillShots, get menu() { return menu; } };
}
