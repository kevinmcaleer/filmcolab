// Project covers (issue #479): which shot a project's cover is drawn from, its
// tint and its stage chip. Shared by the projects page and the quick switcher,
// which loads this file on any page (issue #476), so nothing here may reuse a
// name another page's script declares.

const COVER_COLOURS = 8;

// Every tile has a 16:9 cover so projects can be told apart at a glance: the
// published video's own thumbnail, else a shot of the project drawn with the
// layered thumbnails (shot_thumbnails.js).

// Kinds of shot that show the subject of the video, not just someone talking
const COVER_TELLING_KINDS = ['screen_recording', 'top_down', 'broll'];

function isTellingShot(shot) {
    return Boolean(shot.placeholder_config)
        || COVER_TELLING_KINDS.includes(shotKind(shot.camera_direction))
        || thumbnailPropsIn(`${shot.title || ''} ${shot.markdown_content || ''}`).length > 0;
}

// The shot a cover is drawn from: the one chosen on the project page, else
// the first that shows something, else the first; null when there are no shots
function coverShot(sb) {
    const shots = sb.cover_shots || [];
    return shots.find(shot => shot.id === sb.cover_card_id) || shots.find(isTellingShot) || shots[0] || null;
}

// A colour for the cover's tint: its series' colour, so a series reads as a
// set (issue #480), else one that is the same every time for the project
function coverColour(sb) {
    return sb.series_colour || (sb.id % COVER_COLOURS) + 1;
}

const STAGE_CHIPS = {
    develop: 'Develop', script: 'Script', storyboard: 'Storyboard', rehearse: 'Rehearse',
    shoot: 'Shoot', edit: 'Edit', publish: 'Publish', learn: 'Published',
};

// Where the video is: "Script", "Shoot 3 of 14", "Published"
function stageChipText(sb) {
    const shots = (sb.scene_shots || []).reduce((sum, n) => sum + n, 0);
    if (sb.stage === 'shoot' && shots) return `Shoot ${sb.shots_filmed || 0} of ${shots}`;
    if (sb.stage === 'publish' && sb.main_video) return 'Published';
    return STAGE_CHIPS[sb.stage] || STAGE_CHIPS.script;
}

// The picture inside a cover: the published video's thumbnail, else a shot
// drawn with the layered thumbnails, else one drawn from the project's name
function coverPictureHTML(sb) {
    const video = sb.main_video;
    if (video && video.thumbnail_url) {
        const url = String(video.thumbnail_url).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
        return `<img src="${url}" alt="" loading="lazy">`;
    }
    const shot = coverShot(sb);
    return shotThumbnailSvg(shot || { id: sb.id, title: sb.title }, { title: !shot });
}
