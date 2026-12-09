// Performance dashboard (issue #205): every project with a published main
// video, its numbers at 7 and 28 days, and each group's median against the
// channel's, to see which kinds of video do well. Rows link to the project.

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const PERF_VIEW_KEY = 'filmcolab.performance';
const PERF_FORMAT_NAMES = {
    tutorial: 'Tutorial', review: 'Review', build: 'Build', explainer: 'Explainer',
    walkthrough: 'Walkthrough', showcase: 'Showcase', other: 'Other',
};
const PERF_METRICS = {
    views_7d: { label: 'views at 7 days', format: value => perfCount(value) },
    views_28d: { label: 'views at 28 days', format: value => perfCount(value) },
    avg_view_percent: { label: 'average viewed', format: value => `${Number(value).toFixed(1)}%` },
    ctr_percent: { label: 'click-through rate', format: value => `${Number(value).toFixed(1)}%` },
    subscribers_gained: { label: 'subscribers gained', format: value => perfCount(value) },
};
// Table columns: key, heading, how a cell shows, numeric (right aligned, sorts high first)
const PERF_COLUMNS = [
    ['project_title', 'Video', null, false],
    ['video_format', 'Format', v => PERF_FORMAT_NAMES[v.video_format] || v.video_format || '', false],
    ['length_seconds', 'Length', v => (v.length_seconds ? formatTimecode(v.length_seconds) : ''), true],
    ['published_at', 'Published', v => (v.published_at ? formatDate(v.published_at) : ''), false],
    ['views_7d', 'Views 7 days', v => perfValue(v.views_7d, perfCount), true],
    ['views_28d', 'Views 28 days', v => perfValue(v.views_28d, perfCount), true],
    ['avg_view_percent', 'Average viewed', v => perfValue(v.avg_view_percent, PERF_METRICS.avg_view_percent.format), true],
    ['ctr_percent', 'Click-through', v => perfValue(v.ctr_percent, PERF_METRICS.ctr_percent.format), true],
    ['subscribers_gained', 'Subscribers', v => perfValue(v.subscribers_gained, perfCount), true],
];

const performanceView = { group: 'format', metric: 'views_28d', sort: 'published_at', descending: true };
let performanceData = null;

function perfCount(value) {
    return Math.round(Number(value)).toLocaleString('en-GB');
}

// A group's name as the page shows it: formats by their display name
function perfGroupName(name) {
    return performanceData.group === 'format' ? (PERF_FORMAT_NAMES[name] || name) : name;
}

function perfValue(value, format) {
    return value === null || value === undefined ? '–' : format(value);
}

function perfText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function restorePerformanceView() {
    try {
        Object.assign(performanceView, JSON.parse(localStorage.getItem(PERF_VIEW_KEY) || '{}'));
    } catch (error) { /* a bad saved view is ignored */ }
    if (!PERF_METRICS[performanceView.metric]) performanceView.metric = 'views_28d';
    document.getElementById('perf-group').value = performanceView.group;
    document.getElementById('perf-metric').value = performanceView.metric;
}

function setPerformanceView(key, value) {
    performanceView[key] = value;
    try {
        localStorage.setItem(PERF_VIEW_KEY, JSON.stringify(performanceView));
    } catch (error) { /* private browsing */ }
    if (key === 'group' || key === 'metric') loadPerformance();
    else renderPerformanceTable();
}

async function loadPerformance() {
    const loading = document.getElementById('perf-loading');
    try {
        performanceData = await apiRequest(`/api/performance?group=${encodeURIComponent(performanceView.group)}&metric=${encodeURIComponent(performanceView.metric)}`);
        renderPerformance();
    } catch (error) {
        showFlashMessage(`Couldn't load the numbers. ${error.message}`, 'danger');
    } finally {
        loading.hidden = true;
    }
}

function renderPerformance() {
    const videos = performanceData.videos;
    document.getElementById('perf-empty').hidden = videos.length > 0;
    document.getElementById('perf-content').hidden = videos.length === 0;
    document.getElementById('perf-count').textContent = videos.length === 1 ? '1 published video' : `${videos.length} published videos`;
    if (!videos.length) return;
    renderPerformanceGroups();
    renderPerformanceTable();
}

// One bar per group, its length the group's median, with a line at the channel median
function renderPerformanceGroups() {
    const { groups, channel_median: channel, metric, min_group_size: minSize } = performanceData;
    const info = PERF_METRICS[metric];
    document.getElementById('perf-channel').textContent = channel === null
        ? `No video has ${info.label} yet. Open a video's Stats on its project page to add numbers.`
        : `Channel median: ${info.format(channel)} ${info.label}. Groups with fewer than ${minSize} measured videos are too few to judge.`;
    const top = Math.max(channel || 0, ...groups.map(g => g.median || 0)) || 1;
    const bars = document.getElementById('perf-bars');
    bars.innerHTML = groups.map(group => `
        <li class="perf-bar-row${group.too_few ? ' is-too-few' : ''}">
            <span class="perf-bar-name">${perfText(perfGroupName(group.name))}</span>
            <span class="perf-bar-track">
                ${group.median === null ? '' : `<span class="perf-bar" data-fraction="${group.median / top}"></span>`}
                ${channel === null ? '' : `<span class="perf-bar-channel" data-fraction="${channel / top}" aria-hidden="true"></span>`}
            </span>
            <span class="perf-bar-value">${group.median === null ? 'No numbers' : perfText(info.format(group.median))}
                ${group.vs_channel === null ? '' : `<span class="perf-bar-vs">${group.vs_channel.toFixed(1)}× channel</span>`}</span>
            <span class="perf-bar-size">${group.measured} of ${group.videos === 1 ? '1 video' : `${group.videos} videos`}${group.too_few ? ' · too few to judge' : ''}</span>
        </li>`).join('');
    // Widths are set here so the template keeps no inline styles
    bars.querySelectorAll('[data-fraction]').forEach(el => {
        const percent = `${Math.min(100, Number(el.dataset.fraction) * 100)}%`;
        if (el.classList.contains('perf-bar')) el.style.width = percent;
        else el.style.left = percent;
    });
}

function sortedPerformanceVideos() {
    const { sort, descending } = performanceView;
    const numeric = PERF_COLUMNS.find(([key]) => key === sort)?.[3];
    return [...performanceData.videos].sort((a, b) => {
        const x = a[sort];
        const y = b[sort];
        // Unknown values go last whichever way the column is sorted
        if (x === null || x === undefined || x === '') return 1;
        if (y === null || y === undefined || y === '') return -1;
        const order = numeric ? x - y : String(x).localeCompare(String(y));
        return descending ? -order : order;
    });
}

function sortPerformance(key) {
    const numeric = PERF_COLUMNS.find(([column]) => column === key)?.[3];
    if (performanceView.sort === key) {
        setPerformanceView('descending', !performanceView.descending);
    } else {
        performanceView.sort = key;
        setPerformanceView('descending', numeric || key === 'published_at');
    }
}

function renderPerformanceTable() {
    if (!performanceData) return;
    document.getElementById('perf-head').innerHTML = PERF_COLUMNS.map(([key, heading, , numeric]) => {
        const sorted = performanceView.sort === key;
        const aria = sorted ? ` aria-sort="${performanceView.descending ? 'descending' : 'ascending'}"` : '';
        return `<th scope="col"${aria} class="${numeric ? 'is-number' : ''}">
            <button type="button" class="btn btn-link perf-sort" onclick="sortPerformance('${key}')">${heading}${sorted ? ` <i class="bi bi-arrow-${performanceView.descending ? 'down' : 'up'}" aria-hidden="true"></i>` : ''}</button>
        </th>`;
    }).join('');
    document.getElementById('perf-rows').innerHTML = sortedPerformanceVideos().map(video => `
        <tr>
            <th scope="row">
                <div class="perf-video">
                    ${video.thumbnail_url ? `<img class="perf-thumb" src="${perfText(video.thumbnail_url)}" alt="">` : '<span class="perf-thumb" aria-hidden="true"><i class="bi bi-youtube"></i></span>'}
                    <span>
                        <a class="perf-project" href="/storyboards/${video.storyboard_id}">${perfText(video.project_title)}</a>
                        <a class="perf-watch" href="${perfText(video.url)}" target="_blank" rel="noopener">${perfText(video.video_title || 'Watch on YouTube')}</a>
                    </span>
                </div>
            </th>
            ${PERF_COLUMNS.slice(1).map(([, , cell, numeric]) => `<td class="${numeric ? 'is-number' : ''}">${perfText(cell(video))}</td>`).join('')}
        </tr>`).join('');
}

// ---- learnings for agents (issue #206) ----

let performanceLearnings = null;

async function loadLearnings() {
    try {
        performanceLearnings = await apiRequest('/api/performance/learnings');
        renderLearnings();
    } catch (error) {
        document.getElementById('perf-learnings-status').textContent = `Couldn't load the learnings. ${error.message}`;
    }
}

function renderLearnings() {
    const learnings = performanceLearnings;
    document.getElementById('perf-learnings-text').value = learnings.text;
    document.getElementById('perf-learnings-reset').hidden = !learnings.edited;
    document.getElementById('perf-learnings-status').textContent = learnings.edited
        ? `Agents get your wording, saved ${formatDate(learnings.edited_at)}.`
        : `Built from the numbers of ${learnings.data.measured_videos} of ${learnings.data.published_videos} videos.`;
}

async function saveLearnings(event) {
    event?.preventDefault();
    const text = document.getElementById('perf-learnings-text').value.trim();
    if (!text) {
        document.getElementById('perf-learnings-status').textContent = 'Type the learnings, or choose Use the summary.';
        return;
    }
    try {
        performanceLearnings = await apiRequest('/api/performance/learnings', { method: 'PUT', body: JSON.stringify({ text }) });
        renderLearnings();
    } catch (error) {
        document.getElementById('perf-learnings-status').textContent = `Couldn't save. ${error.message}`;
    }
}

async function resetLearnings() {
    try {
        performanceLearnings = await apiRequest('/api/performance/learnings', { method: 'DELETE' });
        renderLearnings();
    } catch (error) {
        document.getElementById('perf-learnings-status').textContent = `Couldn't go back to the summary. ${error.message}`;
    }
}

// The CSV comes from the API with the sign-in header, so it is fetched, then saved
async function exportPerformanceCsv() {
    try {
        const response = await fetch(`${API_BASE_URL}/api/performance/export.csv`, {
            headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
        if (!response.ok) throw new Error('Try again.');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([await response.text()], { type: 'text/csv' }));
        link.download = 'filmcolab_performance.csv';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (error) {
        showFlashMessage(`Couldn't export the table. ${error.message}`, 'danger');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    restorePerformanceView();
    loadPerformance();
    loadLearnings();
});
