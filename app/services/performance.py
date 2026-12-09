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

from app.models import PublishedVideo, Storyboard, StoryboardCollaborator, User, VideoStat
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
    result = []
    for video in videos:
        project = storyboards[video.storyboard_id]
        rows = stats[video.id]
        marks = milestones(video, rows)
        result.append(VideoPerformance(
            storyboard_id=project.id, project_title=project.title, video_id=video.id,
            video_title=video.title, thumbnail_url=video.thumbnail_url,
            url=youtube.watch_url(video.video_id, video.kind),
            video_format=project.video_format, series=project.series, tags=list(project.tags or []),
            hook_style=project.hook_style, length_seconds=video.duration_seconds or project.target_seconds,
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
