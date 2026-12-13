// Script templates (issue 321): the "Start from" choices when a project is
// made, and "Save as a template" for a project of your own.

// Adds FilmColab's templates and your own after "A blank script"
async function loadTemplateChoices() {
    const box = document.getElementById('template-choices');
    if (!box) return;
    let templates = [];
    try {
        templates = (await apiRequest('/api/templates')).templates || [];
    } catch (error) {
        // A blank script still works
        return;
    }
    box.querySelectorAll('[data-template]').forEach(el => el.remove());
    for (const template of templates) {
        const label = document.createElement('label');
        label.className = 'template-option';
        label.dataset.template = template.key;
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'template';
        input.value = template.key;
        const text = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = template.name;
        const about = document.createElement('span');
        about.className = 'template-option-about';
        about.textContent = template.mine ? (template.description || 'Your template') : template.description;
        text.append(name, about);
        label.append(input, text);
        if (!template.mine) {
            box.append(label);
            continue;
        }
        // Your own: a Delete button beside it (a button can't sit inside the label)
        label.removeAttribute('data-template');
        const row = document.createElement('div');
        row.className = 'template-option-row';
        row.dataset.template = template.key;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-link template-option-delete';
        remove.textContent = 'Delete';
        remove.setAttribute('aria-label', `Delete the template "${template.name}"`);
        remove.addEventListener('click', () => deleteOwnTemplate(template));
        row.append(label, remove);
        box.append(row);
    }
}

// The chosen template's key, or null for a blank script
function chosenTemplate(form) {
    return form.querySelector('input[name="template"]:checked')?.value || null;
}

async function deleteOwnTemplate(template) {
    const ok = await askConfirm({
        title: `Delete "${template.name}"?`,
        body: 'Projects you started from it keep their script.',
        confirmLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    try {
        await apiRequest(`/api/templates/${template.id}`, { method: 'DELETE' });
        await loadTemplateChoices();
    } catch (error) {
        showFlashMessage(`Couldn't delete the template. ${error.message}`, 'danger');
    }
}

// Save a project's script and video details as a template of your own
async function saveProjectAsTemplate(storyboard) {
    const name = await askText({
        title: 'Save as a template',
        label: 'Template name',
        value: storyboard.title,
        confirmLabel: 'Save',
    });
    if (!name || !name.trim()) return;
    try {
        await apiRequest('/api/templates', {
            method: 'POST',
            body: JSON.stringify({ storyboard_id: storyboard.id, name: name.trim() }),
        });
        showFlashMessage(`Saved "${name.trim()}". Pick it under Start from when you make a project.`, 'success');
        await loadTemplateChoices();
    } catch (error) {
        showFlashMessage(`Couldn't save the template. ${error.message}`, 'danger');
    }
}
