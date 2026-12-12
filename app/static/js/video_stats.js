// Video stats on the project page (issue #203): under a published video, its
// views by day since publishing, the numbers at 24 hours, 7 days and 28 days,
// and for editors: fetch today's public counts, type a day's numbers (such as
// impressions and click-through rate from YouTube Studio), or import a Studio CSV.
// Needs published_videos.js (videosEndpoint, openVideoStats, canEditVideos).

const videoStatsCache = new Map();

const STAT_MILESTONES = [['24h', '24 hours'], ['7d', '7 days'], ['28d', '28 days']];
const STAT_ROWS = [
    ['views', 'Views', formatStatCount],
    ['likes', 'Likes', formatStatCount],
    ['comments', 'Comments', formatStatCount],
    ['impressions', 'Impressions', formatStatCount],
    ['ctr_percent', 'Click-through rate', formatStatPercent],
    ['avg_view_percent', 'Average viewed', formatStatPercent],
    ['avg_view_seconds', 'Average view', value => formatTimecode(value)],
    ['watch_minutes', 'Watch time', value => `${formatStatCount(Math.round(value / 60))} h`],
    ['subscribers_gained', 'Subscribers', formatStatCount],
];
// Fields of the typed-numbers form, in its order
const STAT_INPUTS = [
    ['views', 'Views', '1'], ['likes', 'Likes', '1'], ['comments', 'Comments', '1'],
    ['impressions', 'Impressions', '1'], ['ctr_percent', 'Click-through rate (%)', '0.1'],
    ['avg_view_percent', 'Average viewed (%)', '0.1'], ['subscribers_gained', 'Subscribers', '1'],
];
const STATS_CHART = { width: 600, height: 160, padLeft: 8, padRight: 8, padTop: 12, padBottom: 22 };

function formatStatCount(value) {
    return Number(value).toLocaleString('en-GB');
}

function formatStatPercent(value) {
    return `${Number(value).toFixed(1)}%`;
}

function statsEndpoint(videoId, suffix = '') {
    return videosEndpoint(`/${videoId}/stats${suffix}`);
}

function toggleVideoStats(videoId) {
    if (openVideoStats.has(videoId)) {
        openVideoStats.delete(videoId);
        const panel = document.getElementById(`video-stats-${videoId}`);
        if (panel) panel.hidden = true;
        document.querySelector(`[aria-controls="video-stats-${videoId}"]`)?.setAttribute('aria-expanded', 'false');
        return;
    }
    openVideoStats.add(videoId);
    document.querySelector(`[aria-controls="video-stats-${videoId}"]`)?.setAttribute('aria-expanded', 'true');
    loadVideoStats(videoId);
}

async function loadVideoStats(videoId) {
    const panel = document.getElementById(`video-stats-${videoId}`);
    if (!panel) return;
    panel.hidden = false;
    if (!videoStatsCache.has(videoId)) panel.innerHTML = '<p class="video-row-meta">Loading the numbers…</p>';
    try {
        videoStatsCache.set(videoId, await apiRequest(statsEndpoint(videoId)));
        renderVideoStats(videoId);
    } catch (error) {
        panel.innerHTML = `<p class="text-danger small">Couldn't load the numbers. ${escapeVideoText(error.message)}</p>`;
    }
}

// Days since publishing (or since the first stored day) for the x axis
function statsDayNumber(stats, day) {
    const start = stats.published_at ? stats.published_at.slice(0, 10) : stats.days[0].day;
    return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000);
}

// Views by day as a line, with an invisible strip per day for the hover tooltip
function statsChartHTML(stats) {
    const points = stats.days.filter(day => day.views !== null && day.views !== undefined)
        .map(day => ({ day: day.day, n: statsDayNumber(stats, day.day), views: day.views }));
    if (points.length < 2) {
        return '<p class="video-row-meta">The chart appears once there are views for two days.</p>';
    }
    const c = STATS_CHART;
    const minN = Math.min(...points.map(p => p.n));
    const maxN = Math.max(...points.map(p => p.n));
    const maxViews = Math.max(...points.map(p => p.views), 1);
    const x = n => c.padLeft + (n - minN) / Math.max(maxN - minN, 1) * (c.width - c.padLeft - c.padRight);
    const y = v => c.padTop + (1 - v / maxViews) * (c.height - c.padTop - c.padBottom);
    const line = points.map(p => `${x(p.n).toFixed(1)},${y(p.views).toFixed(1)}`).join(' ');
    const step = (c.width - c.padLeft - c.padRight) / Math.max(points.length - 1, 1);
    const dayLabel = n => (stats.published_at ? `Day ${n}` : formatDate(points.find(p => p.n === n).day));
    // Title and thumbnail changes (issue #207) as numbered lines at their day
    const markers = (stats.changes || []).map((change, index) => ({ index, n: statsDayNumber(stats, change.day) }))
        .filter(marker => marker.n >= minN && marker.n <= maxN);
    return `
        <figure class="video-stats-chart">
            <figcaption class="video-row-meta">Total views${stats.published_at ? ' since publishing' : ''}, up to ${formatStatCount(maxViews)}</figcaption>
            <svg viewBox="0 0 ${c.width} ${c.height}" role="img" aria-label="Total views by day: ${points.length} days, ${formatStatCount(points.at(-1).views)} views on the last">
                <line class="video-stats-axis" x1="${c.padLeft}" x2="${c.width - c.padRight}" y1="${y(0)}" y2="${y(0)}"></line>
                ${markers.map(marker => `<line class="video-stats-change" x1="${x(marker.n).toFixed(1)}" x2="${x(marker.n).toFixed(1)}" y1="${c.padTop}" y2="${y(0)}"></line>
                <text class="video-stats-change-label" x="${(x(marker.n) + 3).toFixed(1)}" y="${c.padTop + 8}">${marker.index + 1}</text>`).join('')}
                <polyline class="video-stats-line" points="${line}"></polyline>
                <text class="video-stats-label" x="${c.padLeft}" y="${c.height - 6}">${dayLabel(minN)}</text>
                <text class="video-stats-label" x="${c.width - c.padRight}" y="${c.height - 6}" text-anchor="end">${dayLabel(maxN)}</text>
                <line class="video-stats-cross" x1="0" x2="0" y1="${c.padTop}" y2="${y(0)}" hidden></line>
                <circle class="video-stats-dot" r="4" hidden></circle>
                ${points.map((p, i) => `<rect class="video-stats-hit" x="${(x(p.n) - step / 2).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${c.height}"
                    data-x="${x(p.n).toFixed(1)}" data-y="${y(p.views).toFixed(1)}" data-tip="${escapeVideoText(`${formatDate(p.day)}: ${formatStatCount(p.views)} views in total`)}"></rect>`).join('')}
            </svg>
            <p class="video-stats-tip" role="status"></p>
        </figure>`;
}

function showStatsPoint(figure, hit) {
    const cross = figure.querySelector('.video-stats-cross');
    const dot = figure.querySelector('.video-stats-dot');
    cross.removeAttribute('hidden');
    dot.removeAttribute('hidden');
    cross.setAttribute('x1', hit.dataset.x);
    cross.setAttribute('x2', hit.dataset.x);
    dot.setAttribute('cx', hit.dataset.x);
    dot.setAttribute('cy', hit.dataset.y);
    figure.querySelector('.video-stats-tip').textContent = hit.dataset.tip;
}

function hideStatsPoint(figure) {
    figure.querySelector('.video-stats-cross').setAttribute('hidden', '');
    figure.querySelector('.video-stats-dot').setAttribute('hidden', '');
    figure.querySelector('.video-stats-tip').textContent = '';
}

// The numbers at 24 hours, 7 days and 28 days; rows nobody has are left out
function milestonesTableHTML(stats) {
    const rows = STAT_ROWS.filter(([field]) => STAT_MILESTONES.some(([key]) => stats.milestones[key]?.[field] != null));
    if (!rows.length) {
        return `<p class="video-row-meta">${stats.published_at
            ? 'No numbers yet for 24 hours, 7 days or 28 days after publishing.'
            : 'Type the publish date (Edit) to see the numbers at 24 hours, 7 days and 28 days.'}</p>`;
    }
    const cell = (key, field, format) => {
        const value = stats.milestones[key]?.[field];
        return `<td>${value == null ? '<span class="video-row-meta">–</span>' : escapeVideoText(format(value))}</td>`;
    };
    return `
        <table class="table video-stats-table">
            <thead><tr><th scope="col"></th>${STAT_MILESTONES.map(([, label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
            <tbody>${rows.map(([field, label, format]) => `
                <tr><th scope="row">${label}</th>${STAT_MILESTONES.map(([key]) => cell(key, field, format)).join('')}</tr>`).join('')}
            </tbody>
        </table>`;
}

// Title and thumbnail changes, numbered as on the chart, with views a day either side
function changesHTML(videoId, stats) {
    const changes = stats.changes || [];
    if (!changes.length) return '';
    const effect = change => (change.views_per_day_before === null && change.views_per_day_after === null ? ''
        : `<span class="video-change-effect">Views a day: ${changeRate(change.views_per_day_before)} the week before, ${changeRate(change.views_per_day_after)} the week after</span>`);
    const what = change => {
        if (change.field === 'title') {
            return `Title changed${change.before ? ` from "${escapeVideoText(change.before)}"` : ''} to "${escapeVideoText(change.after)}"`;
        }
        const link = change.after ? ` (<a href="${escapeVideoText(change.after)}" target="_blank" rel="noopener">new image</a>)` : '';
        return `Thumbnail changed${link}`;
    };
    return `
        <h3 class="video-stats-heading">Title and thumbnail changes</h3>
        <ol class="video-changes">
            ${changes.map(change => `
            <li>
                <span class="video-change-what">${formatDate(change.day)}: ${what(change)}${change.source === 'youtube' ? ', found on YouTube' : ''}</span>
                ${change.note ? `<span class="video-row-meta">${escapeVideoText(change.note)}</span>` : ''}
                ${effect(change)}
                ${canEditVideos() ? `<button type="button" class="btn btn-link" onclick="deleteVideoChange(${videoId}, ${change.id})">Remove</button>` : ''}
            </li>`).join('')}
        </ol>`;
}

function changeRate(value) {
    return value === null || value === undefined ? 'unknown' : formatStatCount(Math.round(value));
}

function changeFormHTML(videoId) {
    const today = new Date().toISOString().slice(0, 10);
    return `
        <details class="video-stats-type">
            <summary>Log a title or thumbnail change</summary>
            <form class="video-change-form" onsubmit="logVideoChange(event, ${videoId})">
                <div class="row g-2">
                    <div class="col-sm-4">
                        <label class="form-label" for="video-change-field-${videoId}">What changed</label>
                        <select class="form-select" id="video-change-field-${videoId}" name="field">
                            <option value="title">Title</option>
                            <option value="thumbnail">Thumbnail</option>
                        </select>
                    </div>
                    <div class="col-sm-4">
                        <label class="form-label" for="video-change-day-${videoId}">Day</label>
                        <input type="date" class="form-control" id="video-change-day-${videoId}" name="day" value="${today}" max="${today}" required>
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="video-change-after-${videoId}">New title, or a link to the new thumbnail</label>
                        <input type="text" class="form-control" id="video-change-after-${videoId}" name="after" maxlength="500" autocomplete="off">
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="video-change-note-${videoId}">Note</label>
                        <input type="text" class="form-control" id="video-change-note-${videoId}" name="note" maxlength="500" placeholder="Why it changed" autocomplete="off">
                    </div>
                </div>
                <button type="submit" class="btn btn-primary">Log change</button>
            </form>
        </details>`;
}

async function logVideoChange(event, videoId) {
    event.preventDefault();
    const form = event.target;
    try {
        videoStatsCache.set(videoId, await apiRequest(videosEndpoint(`/${videoId}/changes`), {
            method: 'POST',
            body: JSON.stringify({
                field: form.elements.field.value, day: form.elements.day.value,
                after: form.elements.after.value, note: form.elements.note.value,
            }),
        }));
        renderVideoStats(videoId);
        // A new title shows on the video's row too
        loadProjectVideos();
    } catch (error) {
        showStatsError(videoId, error.message);
    }
}

async function deleteVideoChange(videoId, changeId) {
    try {
        videoStatsCache.set(videoId, await apiRequest(videosEndpoint(`/${videoId}/changes/${changeId}`), { method: 'DELETE' }));
        renderVideoStats(videoId);
    } catch (error) {
        showStatsError(videoId, error.message);
    }
}

function statsToolsHTML(videoId, stats) {
    if (!canEditVideos()) return '';
    const today = new Date().toISOString().slice(0, 10);
    return `
        <div class="video-stats-tools">
            ${stats.can_fetch ? `<button type="button" class="btn btn-light" onclick="refreshVideoStats(${videoId})">Fetch today's numbers</button>` : ''}
            <label class="btn btn-light video-stats-import">
                Import Studio CSV
                <input type="file" accept=".csv,text/csv" class="visually-hidden" onchange="importVideoStats(${videoId}, this)">
            </label>
        </div>
        <details class="video-stats-type">
            <summary>Type a day's numbers</summary>
            <form class="video-stats-form" onsubmit="saveTypedStats(event, ${videoId})">
                <div class="row g-2">
                    <div class="col-sm-4">
                        <label class="form-label" for="video-stats-day-${videoId}">Day</label>
                        <input type="date" class="form-control" id="video-stats-day-${videoId}" name="day" value="${today}" max="${today}" required>
                    </div>
                    ${STAT_INPUTS.map(([field, label, step]) => `
                    <div class="col-sm-4">
                        <label class="form-label" for="video-stats-${field}-${videoId}">${label}</label>
                        <input type="number" class="form-control" id="video-stats-${field}-${videoId}" name="${field}" min="0" step="${step}" inputmode="decimal">
                    </div>`).join('')}
                </div>
                <p class="video-row-meta">Blank fields are left as they are. Impressions and click-through rate are in YouTube Studio, under Analytics.</p>
                <button type="submit" class="btn btn-primary">Save numbers</button>
            </form>
        </details>
        ${changeFormHTML(videoId)}
        <p class="text-danger small" role="alert" id="video-stats-error-${videoId}"></p>`;
}

function renderVideoStats(videoId) {
    const panel = document.getElementById(`video-stats-${videoId}`);
    const stats = videoStatsCache.get(videoId);
    if (!panel || !stats) return;
    const source = stats.can_fetch
        ? 'Views, likes and comments are fetched from YouTube once a day.'
        : 'This site has no YouTube API key, so type the numbers or import them from YouTube Studio.';
    panel.innerHTML = `
        ${statsChartHTML(stats)}
        ${milestonesTableHTML(stats)}
        ${changesHTML(videoId, stats)}
        <p class="video-row-meta">${source}</p>
        ${statsToolsHTML(videoId, stats)}`;
    const figure = panel.querySelector('.video-stats-chart');
    if (figure) {
        figure.querySelectorAll('.video-stats-hit').forEach(hit => {
            hit.addEventListener('mouseenter', () => showStatsPoint(figure, hit));
        });
        figure.querySelector('svg').addEventListener('mouseleave', () => hideStatsPoint(figure));
    }
}

function showStatsError(videoId, message) {
    const error = document.getElementById(`video-stats-error-${videoId}`);
    if (error) error.textContent = message;
}

async function refreshVideoStats(videoId) {
    try {
        videoStatsCache.set(videoId, await apiRequest(statsEndpoint(videoId, '/refresh'), { method: 'POST' }));
        renderVideoStats(videoId);
    } catch (error) {
        showStatsError(videoId, error.message);
    }
}

async function saveTypedStats(event, videoId) {
    event.preventDefault();
    const form = event.target;
    const values = {};
    STAT_INPUTS.forEach(([field]) => {
        const text = form.elements[field].value.trim();
        if (text !== '') values[field] = field.endsWith('percent') ? Number(text) : Math.round(Number(text));
    });
    if (!Object.keys(values).length) {
        showStatsError(videoId, 'Type at least one number.');
        return;
    }
    try {
        videoStatsCache.set(videoId, await apiRequest(statsEndpoint(videoId, `/${form.elements.day.value}`), {
            method: 'PUT', body: JSON.stringify(values),
        }));
        renderVideoStats(videoId);
    } catch (error) {
        showStatsError(videoId, error.message);
    }
}

async function importVideoStats(videoId, input) {
    const file = input.files?.[0];
    if (!file) return;
    try {
        const result = await apiRequest(statsEndpoint(videoId, '/import'), {
            method: 'POST', body: JSON.stringify({ csv: await file.text() }),
        });
        const days = result.imported === 1 ? '1 day' : `${result.imported} days`;
        showFlashMessage(`Imported ${days} of numbers, ${formatDate(result.first_day)} to ${formatDate(result.last_day)}.`, 'success');
        await loadVideoStats(videoId);
    } catch (error) {
        showStatsError(videoId, error.message);
    }
}
