// Channel profile (issue #455): your usual voice, pillars and audiences, which
// every project's creative direction starts from.

// "Hero, Hub,, Help" -> ['Hero', 'Hub', 'Help']
function channelList(text) {
    return String(text || '').split(',').map(item => item.trim()).filter(Boolean);
}

async function loadChannelProfile() {
    const form = document.getElementById('channel-profile-form');
    if (!form) return;
    try {
        const profile = await apiRequest('/api/channel-profile');
        document.getElementById('channel-voice').value = profile.voice || '';
        document.getElementById('channel-pillars').value = (profile.pillars || []).join(', ');
        document.getElementById('channel-audiences').value = (profile.audiences || []).join(', ');
        document.getElementById('channel-notes').value = profile.notes || '';
    } catch (error) {
        /* leaves the form empty: saving still works */
    }
}

async function saveChannelProfile(event) {
    event.preventDefault();
    try {
        await apiRequest('/api/channel-profile', {
            method: 'PUT',
            body: JSON.stringify({
                voice: document.getElementById('channel-voice').value,
                pillars: channelList(document.getElementById('channel-pillars').value),
                audiences: channelList(document.getElementById('channel-audiences').value),
                notes: document.getElementById('channel-notes').value,
            }),
        });
        showFlashMessage('Channel profile saved.', 'success');
    } catch (error) {
        showFlashMessage("Couldn't save the channel profile. Check your connection and try again.", 'danger');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('channel-profile-form');
    if (!form) return;
    form.addEventListener('submit', saveChannelProfile);
    loadChannelProfile();
});
