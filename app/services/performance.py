"""
The performance dashboard (issue #205): every project with a published main
video, with its numbers at 7 and 28 days, grouped by format, series, tag,
length or hook style, so the kinds of video that do well stand out.
"""
from dataclasses import asdict, dataclass, field
from statistics import median
from typing import Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import ChannelLearnings, Cut, PublishedVideo, Storyboard, StoryboardCollaborator, User, VideoStat
from app.services import youtube
from app.services.video_stats import milestones

GROUPS = ("format", "series", "tag", "length", "hook")
METRICS = ("views_7d", "views_28d", "avg_view_percent", "ctr_percent", "subscribers_gained")
# A group needs this many measured videos before its median means much
MIN_GROUP_SIZE = 5
# Length bands, by upper bound in seconds
LENGTH_BANDS = ((300, "Under 5 min"), (600, "5 to 10 min"), (1200, "10 to 20 min"), (None, "20 min and over"))
NONE_LABEL = {"format": "No format", "series": "No series", "tag": "No tags", "length": "Length unknown",
              "hook": "No hook style"}


@dataclass
class VideoPerformance:
    storyboard_id: int
    project_title: str
    video_id: int
    video_title: Optional[str]
    thumbnail_url: Optional[str]
    url: str
    video_format: Optional[str]
    series: Optional[str]
    tags: List[str]
    hook_style: Optional[str]
    length_seconds: Optional[int]
    published_at: Optional[str]
    views_7d: Optional[int] = None
    views_28d: Optional[int] = None
    views_total: Optional[int] = None
    avg_view_percent: Optional[float] = None
    ctr_percent: Optional[float] = None
    subscribers_gained: Optional[int] = None


@dataclass
class GroupSummary:
    name: str
    videos: int
    measured: int
    median: Optional[float]
    # The group's median over the channel's (1.0 is the same)
    vs_channel: Optional[float]
    too_few: bool
    storyboard_ids: List[int] = field(default_factory=list)


def accessible_storyboards(db: Session, user: User):
    collab_ids = db.query(StoryboardCollaborator.storyboard_id).filter(StoryboardCollaborator.user_id == user.id)
    return db.query(Storyboard).filter(or_(Storyboard.user_id == user.id, Storyboard.id.in_(collab_ids)))


def latest(rows: List[VideoStat], name: str):
    """The most recent known value of a field."""
    for row in reversed(rows):
        value = getattr(row, name)
        if value is not None:
            return value
    return None


def video_performance(db: Session, user: User) -> List[VideoPerformance]:
    """Every project the user can open that has a main video, newest published first."""
    storyboards = {s.id: s for s in accessible_storyboards(db, user).all()}
    if not storyboards:
        return []
    videos = db.query(PublishedVideo).filter(
        PublishedVideo.storyboard_id.in_(list(storyboards)), PublishedVideo.is_main.is_(True)
    ).all()
    stats: Dict[int, List[VideoStat]] = {video.id: [] for video in videos}
    if videos:
        for row in db.query(VideoStat).filter(VideoStat.published_video_id.in_(list(stats))).order_by(VideoStat.day):
            stats[row.published_video_id].append(row)
    # A final cut's real length (#438) beats the target when YouTube gave none
    final_lengths = dict(db.query(Cut.storyboard_id, Cut.duration_seconds).filter(
        Cut.storyboard_id.in_(list(storyboards)), Cut.is_final.is_(True), Cut.duration_seconds.isnot(None)
    ).all())
    result = []
    for video in videos:
        project = storyboards[video.storyboard_id]
        final_length = round(final_lengths[project.id]) if final_lengths.get(project.id) else None
        rows = stats[video.id]
        marks = milestones(video, rows)
        result.append(VideoPerformance(
            storyboard_id=project.id, project_title=project.title, video_id=video.id,
            video_title=video.title, thumbnail_url=video.thumbnail_url,
            url=youtube.watch_url(video.video_id, video.kind),
            video_format=project.video_format, series=project.series, tags=list(project.tags or []),
            hook_style=project.hook_style, length_seconds=video.duration_seconds or final_length or project.target_seconds,
            published_at=video.published_at.isoformat() if video.published_at else None,
            views_7d=marks["7d"].views if marks["7d"] else None,
            views_28d=marks["28d"].views if marks["28d"] else None,
            views_total=latest(rows, "views"),
            avg_view_percent=latest(rows, "avg_view_percent"),
            ctr_percent=latest(rows, "ctr_percent"),
            subscribers_gained=latest(rows, "subscribers_gained"),
        ))
    result.sort(key=lambda v: v.published_at or "", reverse=True)
    return result


def length_band(seconds: Optional[int]) -> Optional[str]:
    if not seconds:
        return None
    return next(label for limit, label in LENGTH_BANDS if limit is None or seconds < limit)


def group_keys(video: VideoPerformance, group: str) -> List[str]:
    """The groups a video is in; a video with several tags is in each of them."""
    if group == "tag":
        return video.tags or [NONE_LABEL["tag"]]
    value = {"format": video.video_format, "series": video.series, "length": length_band(video.length_seconds),
             "hook": video.hook_style}[group]
    return [value or NONE_LABEL[group]]


def summarise(videos: List[VideoPerformance], group: str, metric: str):
    """Each group's median of the metric against the channel's, biggest first."""
    measured_all = [getattr(v, metric) for v in videos if getattr(v, metric) is not None]
    channel = median(measured_all) if measured_all else None
    members: Dict[str, List[VideoPerformance]] = {}
    for video in videos:
        for key in group_keys(video, group):
            members.setdefault(key, []).append(video)
    groups = []
    for name, items in members.items():
        values = [getattr(v, metric) for v in items if getattr(v, metric) is not None]
        middle = median(values) if values else None
        groups.append(GroupSummary(
            name=name, videos=len(items), measured=len(values), median=middle,
            vs_channel=round(middle / channel, 2) if middle is not None and channel else None,
            too_few=len(values) < MIN_GROUP_SIZE, storyboard_ids=[v.storyboard_id for v in items],
        ))
    groups.sort(key=lambda g: (g.median is None, -(g.median or 0), g.name.lower()))
    return channel, groups


CSV_FIELDS = ("project_title", "video_title", "url", "video_format", "series", "tags", "hook_style",
              "length_seconds", "published_at", "views_7d", "views_28d", "views_total", "avg_view_percent",
              "ctr_percent", "subscribers_gained")


def csv_rows(videos: List[VideoPerformance]):
    yield list(CSV_FIELDS)
    for video in videos:
        data = asdict(video)
        data["tags"] = ", ".join(video.tags)
        yield ["" if data[name] is None else data[name] for name in CSV_FIELDS]


# ---- learnings for agents (issue #206) ----

# A group needs this many measured videos to be called best or worst
MIN_RANKED_SIZE = 2
TOP_VIDEOS = 3


def _ranked(videos: List[VideoPerformance], group: str):
    """Groups with numbers, best first, each with its sample size."""
    _, groups = summarise(videos, group, "views_28d")
    return [{"name": g.name, "median_views_28d": g.median, "videos": g.measured, "vs_channel": g.vs_channel}
            for g in groups if g.median is not None and g.measured >= MIN_RANKED_SIZE]


def build_learnings(videos: List[VideoPerformance]) -> Dict:
    """What the numbers say so far, as data with its sample sizes."""
    measured = [v for v in videos if v.views_28d is not None]
    channel = median([v.views_28d for v in measured]) if measured else None
    enough = len(measured) >= MIN_GROUP_SIZE
    data = {
        "published_videos": len(videos),
        "measured_videos": len(measured),
        "enough_data": enough,
        "measure": "views at 28 days after publishing",
        "channel_median_views_28d": channel,
        "by_format": _ranked(measured, "format"),
        "by_length": _ranked(measured, "length"),
        "by_hook_style": _ranked(measured, "hook"),
        "top_videos": [
            {"title": v.video_title or v.project_title, "format": v.video_format, "hook_style": v.hook_style,
             "length_seconds": v.length_seconds, "views_28d": v.views_28d}
            for v in sorted(measured, key=lambda v: v.views_28d, reverse=True)[:TOP_VIDEOS]
        ],
        "drop_off_points": None,
        "drop_off_note": "Retention by scene needs a signed-in YouTube channel, which is not available yet.",
    }
    return data


def _group_line(label: str, groups: List[Dict]) -> Optional[str]:
    if len(groups) < 2:
        return None
    best, worst = groups[0], groups[-1]
    return (f"{label}: best {best['name']} (median {round(best['median_views_28d']):,} views, {best['videos']} videos), "
            f"weakest {worst['name']} (median {round(worst['median_views_28d']):,} views, {worst['videos']} videos).")


def learnings_text(data: Dict) -> str:
    """The learnings as plain text for an agent's prompt."""
    lines = ["Channel learnings from FilmColab (views at 28 days after publishing)."]
    if not data["enough_data"]:
        lines.append(
            f"Not enough data yet: {data['measured_videos']} of {data['published_videos']} published videos have "
            f"views at 28 days, and at least {MIN_GROUP_SIZE} are needed. Don't draw conclusions from these numbers.")
    if data["channel_median_views_28d"] is not None:
        lines.append(f"Channel median: {round(data['channel_median_views_28d']):,} views over "
                     f"{data['measured_videos']} videos.")
    if data["enough_data"]:
        for label, key in (("Format", "by_format"), ("Length", "by_length"), ("Hook style", "by_hook_style")):
            line = _group_line(label, data[key])
            if line:
                lines.append(line)
    if data["top_videos"]:
        lines.append("Top videos:")
        for video in data["top_videos"]:
            extra = ", ".join(part for part in (video["format"], video["hook_style"] and f"hook: {video['hook_style']}")
                              if part)
            lines.append(f"- {video['title']}: {video['views_28d']:,} views" + (f" ({extra})" if extra else ""))
    lines.append(data["drop_off_note"])
    return "\n".join(lines)


def learnings_for(db: Session, user: User) -> Optional[str]:
    """
    The learnings an assistant is given as evidence: the user's own wording
    when they edited them, else the generated text once any video is
    published, else None (issue #627).
    """
    edited = db.query(ChannelLearnings).filter(ChannelLearnings.user_id == user.id).first()
    if edited and (edited.text or "").strip():
        return edited.text.strip()
    data = build_learnings(video_performance(db, user))
    return learnings_text(data) if data["published_videos"] else None
