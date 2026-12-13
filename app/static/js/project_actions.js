// Rename and delete a project (storyboard), shared by the project chooser and
// the editor. Both pages include partials/project_modals.html.

// Owner-only actions are offered only when the API says the user owns it
function canManageProject(storyboard) {
    return storyboard?.role === 'owner';
}

// Viewers can read, comment, export and run the teleprompter, but not edit.
// A storyboard not loaded yet counts as editable; the API still enforces roles.
function isViewOnlyProject(storyboard) {
    return storyboard?.role === 'viewer';
}

// The video formats a project can have, as the UI names them
const VIDEO_FORMAT_NAMES = {
    tutorial: 'Tutorial', review: 'Review', build: 'Build', explainer: 'Explainer',
    walkthrough: 'Walkthrough', showcase: 'Showcase', other: 'Other',
};

// "8:00" or "8" (minutes) as seconds; blank is null. Throws a message to show on anything else.
function parseTargetLength(text) {
    const value = String(text ?? '').trim();
    if (!value) return null;
    const match = value.match(/^(\d+)(?::([0-5]\d))?$/);
    const seconds = match ? Number(match[1]) * 60 + Number(match[2] || 0) : 0;
    if (!seconds) throw new Error('Type the target length as minutes:seconds, for example 8:00.');
    return seconds;
}

// Seconds as "8:00" for the target length field
function formatTargetLength(seconds) {
    return seconds ? formatTimecode(seconds) : '';
}

// "micropython, robots" as ["micropython", "robots"]
function parseTags(text) {
    return String(text ?? '').split(',').map(tag => tag.trim()).filter(Boolean);
}

// Offer the series already in use as suggestions in the Series field
function fillSeriesOptions(storyboards) {
    const list = document.getElementById('project-series-options');
    if (!list) return;
    const series = [...new Set((storyboards || []).map(sb => sb.series).filter(Boolean))].sort();
    list.replaceChildren(...series.map(name => Object.assign(document.createElement('option'), { value: name })));
}

// What the Edit project form says, as the body of a PUT
function editProjectBody(form) {
    return {
        title: form.elements.title.value.trim(),
        description: form.elements.description.value.trim(),
        video_format: form.elements.video_format.value || null,
        series: form.elements.series.value.trim() || null,
        tags: parseTags(form.elements.tags.value),
        target_seconds: parseTargetLength(form.elements.target_length.value),
        hook_style: form.elements.hook_style.value.trim() || null,
        target_publish_date: form.elements.target_publish_date.value || null,
        ...(form.elements.writing_style ? { writing_style: form.elements.writing_style.value || null } : {}),
        // The optional Build stage (issue #460): null follows the format
        ...(form.elements.build_stage ? { build_stage: { on: true, off: false }[form.elements.build_stage.value] ?? null } : {}),
    };
}

// Open the Edit project modal; onSaved(updated) runs after a successful save
function openEditProjectModal(storyboard, onSaved) {
    const modalEl = document.getElementById('editProjectModal');
    const form = document.getElementById('edit-project-form');
    const errorEl = document.getElementById('edit-project-error');
    form.elements.title.value = storyboard.title;
    form.elements.description.value = storyboard.description || '';
    form.elements.video_format.value = storyboard.video_format || '';
    form.elements.series.value = storyboard.series || '';
    // Filed in a series, the project carries the series' name (issue #480)
    const inSeries = storyboard.series_colour != null;
    form.elements.series.readOnly = inSeries;
    const seriesHint = document.getElementById('edit-project-series-hint');
    if (seriesHint) seriesHint.hidden = !inSeries;
    form.elements.tags.value = (storyboard.tags || []).join(', ');
    form.elements.target_length.value = formatTargetLength(storyboard.target_seconds);
    form.elements.hook_style.value = storyboard.hook_style || '';
    form.elements.target_publish_date.value = storyboard.target_publish_date || '';
    if (form.elements.writing_style) form.elements.writing_style.value = storyboard.writing_style || '';
    if (form.elements.build_stage) {
        form.elements.build_stage.value = storyboard.build_stage == null ? '' : (storyboard.build_stage ? 'on' : 'off');
    }
    errorEl.textContent = '';
    // Issue 321: a project of your own becomes a starting shape for the next
    const saveTemplate = document.getElementById('edit-project-save-template');
    if (saveTemplate) {
        saveTemplate.hidden = typeof saveProjectAsTemplate !== 'function';
        saveTemplate.onclick = () => {
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            saveProjectAsTemplate(storyboard);
        };
    }

    form.onsubmit = async (event) => {
        event.preventDefault();
        try {
            const updated = await apiRequest(`/api/storyboards/${storyboard.id}`, {
                method: 'PUT',
                body: JSON.stringify(editProjectBody(form))
            });
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            await onSaved(updated);
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Open the Delete project modal; onDeleted() runs after the project is gone.
// While the project is not archived the modal offers Archive instead, which
// archives it and runs onArchived(updated).
function openDeleteProjectModal(storyboard, onDeleted, onArchived) {
    const modalEl = document.getElementById('deleteProjectModal');
    const errorEl = document.getElementById('delete-project-error');
    const archiveBtn = document.getElementById('delete-project-archive');
    document.getElementById('delete-project-name').textContent = storyboard.title;
    errorEl.textContent = '';

    archiveBtn.classList.toggle('d-none', Boolean(storyboard.archived_at) || !onArchived);
    archiveBtn.onclick = async () => {
        try {
            const updated = await setProjectArchived(storyboard, true);
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            await onArchived(updated);
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };

    document.getElementById('delete-project-confirm').onclick = async () => {
        try {
            await apiRequest(`/api/storyboards/${storyboard.id}`, { method: 'DELETE' });
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            await onDeleted();
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Archive or unarchive a project; returns the updated storyboard
async function setProjectArchived(storyboard, archived) {
    const updated = await apiRequest(`/api/storyboards/${storyboard.id}/${archived ? 'archive' : 'unarchive'}`, { method: 'POST' });
    showFlashMessage(archived ? `Archived "${storyboard.title}"` : `Restored "${storyboard.title}"`, 'success');
    return updated;
}
