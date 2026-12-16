// Dialogs and Undo toasts, in place of the browser's own confirm, prompt and
// alert boxes. One Bootstrap modal is built on first use and reused.
//
//   if (await askConfirm({ title: 'Delete scene 2 and its 3 shots?', confirmLabel: 'Delete' })) ...
//   const text = await askText({ title: 'Edit comment', label: 'Comment', value, multiline: true });
//   showUndoToast('Shot deleted', { undo, commit });

const UNDO_SECONDS = 6;

function appDialogElement() {
    let dialog = document.getElementById('app-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.id = 'app-dialog';
    dialog.className = 'modal fade app-dialog';
    dialog.tabIndex = -1;
    dialog.setAttribute('aria-labelledby', 'app-dialog-title');
    dialog.innerHTML = `
        <div class="modal-dialog modal-dialog-centered">
            <form class="modal-content" novalidate>
                <div class="modal-body">
                    <h2 class="app-dialog-title" id="app-dialog-title"></h2>
                    <p class="app-dialog-text" id="app-dialog-text"></p>
                    <div class="app-dialog-field" hidden>
                        <label class="form-label" for="app-dialog-input" id="app-dialog-label"></label>
                        <input type="text" class="form-control" id="app-dialog-input" autocomplete="off">
                        <textarea class="form-control" id="app-dialog-textarea" rows="4" aria-labelledby="app-dialog-label"></textarea>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button>
                    <button type="submit" class="btn" id="app-dialog-confirm"></button>
                </div>
            </form>
        </div>`;
    document.body.appendChild(dialog);
    return dialog;
}

// Opens the dialog and resolves with the result when it has closed:
// true or the entered text when confirmed, false or null otherwise.
function openAppDialog({ title, body = '', confirmLabel, danger = false, field = null }) {
    const dialog = appDialogElement();
    const opener = document.activeElement;
    const text = dialog.querySelector('#app-dialog-text');
    const fieldWrap = dialog.querySelector('.app-dialog-field');
    const input = dialog.querySelector('#app-dialog-input');
    const textarea = dialog.querySelector('#app-dialog-textarea');
    const confirm = dialog.querySelector('#app-dialog-confirm');
    const form = dialog.querySelector('form');

    dialog.querySelector('#app-dialog-title').textContent = title;
    text.textContent = body;
    text.hidden = !body;
    confirm.textContent = confirmLabel;
    confirm.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;

    fieldWrap.hidden = !field;
    const control = field && field.multiline ? textarea : input;
    if (field) {
        dialog.querySelector('#app-dialog-label').textContent = field.label;
        input.hidden = !!field.multiline;
        textarea.hidden = !field.multiline;
        // A password is asked for with its characters hidden and the browser's own fill
        input.type = field.password ? 'password' : 'text';
        input.autocomplete = field.password ? 'current-password' : 'off';
        control.value = field.value || '';
    }

    const modal = bootstrap.Modal.getOrCreateInstance(dialog);
    return new Promise((resolve) => {
        let result = field ? null : false;
        const onSubmit = (event) => {
            event.preventDefault();
            if (field) {
                const value = control.value.trim();
                if (!value) {
                    control.focus();
                    return;
                }
                result = value;
            } else {
                result = true;
            }
            modal.hide();
        };
        const onShown = () => {
            if (field) {
                control.focus();
                control.select();
            } else {
                // A delete is confirmed on purpose: Enter lands on Cancel
                (danger ? dialog.querySelector('[data-bs-dismiss="modal"]') : confirm).focus();
            }
        };
        const onHidden = () => {
            form.removeEventListener('submit', onSubmit);
            dialog.removeEventListener('shown.bs.modal', onShown);
            dialog.removeEventListener('hidden.bs.modal', onHidden);
            if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
            resolve(result);
        };
        form.addEventListener('submit', onSubmit);
        dialog.addEventListener('shown.bs.modal', onShown);
        dialog.addEventListener('hidden.bs.modal', onHidden);
        modal.show();
    });
}

// Closes an open Bootstrap modal and resolves once it has gone, so a dialog
// that follows does not open over it.
function closeModalFirst(modalElement) {
    const modal = modalElement && bootstrap.Modal.getInstance(modalElement);
    if (!modal || !modalElement.classList.contains('show')) return Promise.resolve();
    return new Promise((resolve) => {
        modalElement.addEventListener('hidden.bs.modal', resolve, { once: true });
        modal.hide();
    });
}

// A yes or no question. The title says what will happen.
function askConfirm({ title, body = '', confirmLabel = 'Delete', danger = true }) {
    return openAppDialog({ title, body, confirmLabel, danger });
}

// One line of text, or several with `multiline`. Resolves null when cancelled.
// Asks for the person's password again, before something that should not
// happen on an unattended device. Resolves to the password, or null.
function askPassword({ title, body = '', confirmLabel = 'Continue' }) {
    return openAppDialog({ title, body, confirmLabel, field: { label: 'Your FilmColab password', password: true } });
}

function askText({ title, label, value = '', confirmLabel = 'Save', multiline = false }) {
    return openAppDialog({ title, confirmLabel, field: { label, value, multiline } });
}

// Undo toasts that are still counting down
const pendingUndoToasts = new Set();

// Says what was done and offers Undo for a few seconds. `commit` runs when the
// time is up (or the page is closed); `undo` runs instead if Undo is pressed.
function showUndoToast(message, { undo, commit }) {
    const container = document.getElementById('flash-messages');
    const toast = document.createElement('div');
    toast.className = 'alert alert-info fade show undo-toast';
    toast.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = message;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-link undo-toast-action';
    button.textContent = 'Undo';
    toast.append(text, button);
    container.appendChild(toast);

    let settled = false;
    const settle = (action) => {
        if (settled) return undefined;
        settled = true;
        clearTimeout(timer);
        toast.remove();
        pendingUndoToasts.delete(entry);
        return action();
    };
    const entry = {
        finish: () => settle(commit),
        undo: () => settle(undo),
    };
    const timer = setTimeout(entry.finish, UNDO_SECONDS * 1000);
    button.addEventListener('click', entry.undo);
    pendingUndoToasts.add(entry);
    return entry;
}

// Carry out every pending delete now (leaving the page must not lose them)
function finishPendingUndoToasts() {
    return Promise.all([...pendingUndoToasts].map(entry => entry.finish()));
}

window.addEventListener('pagehide', finishPendingUndoToasts);
