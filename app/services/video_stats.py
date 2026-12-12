"""
Daily video stats (issue #203). Without a channel sign-in (#202) the numbers
come from three places: the public counts (views, likes, comments) from the
YouTube Data API when YOUTUBE_API_KEY is set, typed in by hand, or imported
from a YouTube Studio CSV export (impressions and click-through rate are only
in Studio). Every count is a total up to that day; the averages and
click-through rate are for the video's life up to that day.
"""
import asyncio
import csv
import hashlib
import io
import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Dict, Iterable, List, Optional, Tuple

import httpx
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import JobRun, PublishedVideo, VideoChange, VideoStat
from app.services.youtube import best_thumbnail
from config.settings import settings

logger = logging.getLogger(__name__)

STAT_FIELDS = ("views", "watch_minutes", "avg_view_seconds", "avg_view_percent", "likes", "comments",
               "subscribers_gained", "impressions", "ctr_percent")
# The ages a video is compared at, in days after publishing
MILESTONES = {"24h": 1, "7d": 7, "28d": 28}
# A milestone may use a day up to this many days late (the job missed a day)
MILESTONE_SLACK_DAYS = 2
DATA_API_URL = "https://www.googleapis.com/youtube/v3/videos"
DATA_API_BATCH = 50  # ids per Data API call; one call costs one quota unit
JOB_NAME = "video_stats"
JOB_CHECK_SECONDS = 3600
# The small thumbnail, fetched to notice a new one: its URL never changes
THUMBNAIL_URL = "https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"
# Days either side of a change that views per day are measured over
CHANGE_WINDOW_DAYS = 7


class StatsImportError(ValueError):
    """The CSV can't be read as a YouTube Studio export."""


# ---- storing ----

def stats_row(db: Session, video: PublishedVideo, day: date) -> VideoStat:
    """The video's row for the day, made if there is none yet."""
    row = db.query(VideoStat).filter(VideoStat.published_video_id == video.id, VideoStat.day == day).first()
    if row is None:
        row = VideoStat(published_video_id=video.id, day=day)
        db.add(row)
    return row


def record_stats(db: Session, video: PublishedVideo, day: date, values: Dict, source: str) -> VideoStat:
    """Set the given numbers for the day; numbers not given are left as they were."""
    row = stats_row(db, video, day)
    for field, value in values.items():
        if field in STAT_FIELDS:
            setattr(row, field, value)
    row.source = source
    return row


# ---- public counts from the Data API ----

async def fetch_public_counts(video_ids: List[str], transport: Optional[httpx.AsyncBaseTransport] = None
                              ) -> Dict[str, Dict[str, Optional[int]]]:
    """
    Views, likes and comments for each video, by video id, with its current
    title and thumbnail link (the same call, at no extra quota). A video
    YouTube doesn't return (private or deleted) is left out. Errors are raised.
    """
    counts: Dict[str, Dict[str, Optional[int]]] = {}
    async with httpx.AsyncClient(timeout=10.0, transport=transport) as client:
        for start in range(0, len(video_ids), DATA_API_BATCH):
            batch = video_ids[start:start + DATA_API_BATCH]
            response = await client.get(DATA_API_URL, params={
                "id": ",".join(batch), "part": "statistics,snippet", "key": settings.YOUTUBE_API_KEY,
            })
            response.raise_for_status()
            for item in response.json().get("items") or []:
                statistics = item.get("statistics") or {}
                snippet = item.get("snippet") or {}
                # A hidden like or comment count is missing, which is unknown, not zero
                counts[item["id"]] = {
                    "views": _int(statistics.get("viewCount")),
                    "likes": _int(statistics.get("likeCount")),
                    "comments": _int(statistics.get("commentCount")),
                    "title": snippet.get("title"),
                    "thumbnail_url": best_thumbnail(snippet.get("thumbnails") or {}),
                }
    return counts


def _int(value) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


async def sync_public_stats(db: Session, day: Optional[date] = None, videos: Optional[Iterable[PublishedVideo]] = None,
                            transport: Optional[httpx.AsyncBaseTransport] = None) -> Tuple[int, Optional[str]]:
    """
    Store today's public counts for the videos (all linked YouTube videos by
    default). Returns how many were stored and the error, if the lookup failed;
    a failure stores nothing, so it never shows as zeros.
    """
    if not settings.YOUTUBE_API_KEY:
        return 0, "YOUTUBE_API_KEY is not set"
    day = day or datetime.now(timezone.utc).date()
    if videos is None:
        videos = db.query(PublishedVideo).filter(PublishedVideo.platform == "youtube").all()
    videos = list(videos)
    if not videos:
        return 0, None
    try:
        counts = await fetch_public_counts(sorted({video.video_id for video in videos}), transport=transport)
    except (httpx.HTTPError, ValueError, KeyError) as error:
        logger.warning("Couldn't fetch YouTube stats for %s videos: %s", len(videos), error)
        return 0, f"YouTube didn't answer: {error}"
    hashes = await fetch_thumbnail_hashes([v.video_id for v in videos if v.video_id in counts], transport)
    stored = 0
    for video in videos:
        values = counts.get(video.video_id)
        if values is None:
            logger.info("YouTube returned no stats for video %s (private or deleted?)", video.video_id)
            continue
        record_stats(db, video, day, values, "youtube")
        note_changes(db, video, day, values.get("title"), values.get("thumbnail_url"), hashes.get(video.video_id))
        stored += 1
    db.commit()
    return stored, None


# ---- title and thumbnail changes (issue #207) ----

async def fetch_thumbnail_hashes(video_ids: List[str], transport: Optional[httpx.AsyncBaseTransport] = None
                                 ) -> Dict[str, str]:
    """A hash of each video's small thumbnail image; a video whose image can't be fetched is left out."""
    hashes: Dict[str, str] = {}
    async with httpx.AsyncClient(timeout=10.0, transport=transport) as client:
        for video_id in video_ids:
            try:
                response = await client.get(THUMBNAIL_URL.format(video_id=video_id))
                response.raise_for_status()
            except httpx.HTTPError as error:
                logger.info("Couldn't fetch the thumbnail of %s: %s", video_id, error)
                continue
            hashes[video_id] = hashlib.sha256(response.content).hexdigest()
    return hashes


def log_change(db: Session, video: PublishedVideo, day: date, field: str, before: Optional[str],
               after: Optional[str], source: str, note: Optional[str] = None,
               user_id: Optional[int] = None) -> VideoChange:
    change = VideoChange(published_video_id=video.id, day=day, field=field, before=before, after=after,
                         source=source, note=note, created_by=user_id)
    db.add(change)
    return change


def note_changes(db: Session, video: PublishedVideo, day: date, title: Optional[str],
                 thumbnail_url: Optional[str], thumbnail_hash: Optional[str]) -> None:
    """
    Log a new title or thumbnail found at the sync and keep the video's
    details current. The first sync only records what is there.
    """
    if title and video.title and title != video.title:
        log_change(db, video, day, "title", video.title, title, "youtube")
    if title:
        video.title = title
    if thumbnail_hash and video.thumbnail_hash and thumbnail_hash != video.thumbnail_hash:
        log_change(db, video, day, "thumbnail", None, thumbnail_url or video.thumbnail_url, "youtube",
                   note="A new thumbnail was found on YouTube.")
    if thumbnail_hash:
        video.thumbnail_hash = thumbnail_hash
    if thumbnail_url and not video.thumbnail_url:
        video.thumbnail_url = thumbnail_url


def views_per_day(rows: List[VideoStat], start: date, end: date) -> Optional[float]:
    """Average views a day between two days, from the first and last totals stored between them."""
    known = [row for row in rows if row.views is not None and start <= row.day <= end]
    if len(known) < 2 or known[-1].day == known[0].day:
        return None
    return round((known[-1].views - known[0].views) / (known[-1].day - known[0].day).days, 1)


def change_effect(rows: List[VideoStat], day: date) -> Tuple[Optional[float], Optional[float]]:
    """Views a day in the week before a change and the week after it."""
    window = timedelta(days=CHANGE_WINDOW_DAYS)
    return views_per_day(rows, day - window, day), views_per_day(rows, day, day + window)


# ---- the daily job ----

def claim_job(db: Session, name: str, day: date) -> Optional[JobRun]:
    """Claim today's run of a job; None when another worker already has it."""
    run = JobRun(name=name, day=day)
    db.add(run)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return None
    return run


async def run_daily_stats(session_factory: Callable[[], Session], now: Optional[datetime] = None,
                          transport: Optional[httpx.AsyncBaseTransport] = None) -> Optional[str]:
    """Run today's stats sync if no worker has yet; returns the outcome, or None when skipped."""
    if not settings.YOUTUBE_API_KEY:
        return None
    day = (now or datetime.now(timezone.utc)).date()
    with session_factory() as db:
        run = claim_job(db, JOB_NAME, day)
        if run is None:
            return None
        try:
            stored, error = await sync_public_stats(db, day, transport=transport)
            outcome = error or f"stored {stored}"
        except Exception as error:  # noqa: BLE001 - logged, and the job tries again tomorrow
            logger.exception("Daily video stats failed")
            db.rollback()
            outcome = f"failed: {error}"
        run.finished_at = datetime.now(timezone.utc)
        run.outcome = outcome[:255]
        db.commit()
        logger.info("Daily video stats for %s: %s", day, outcome)
        return outcome


async def daily_stats_loop(session_factory: Callable[[], Session]) -> None:
    """Check every hour whether today's stats have been fetched (runs in every worker; one wins)."""
    while True:
        try:
            await run_daily_stats(session_factory)
        except Exception:  # noqa: BLE001 - e.g. the table is missing before migrations ran
            logger.warning("Couldn't run the daily video stats", exc_info=True)
        await asyncio.sleep(JOB_CHECK_SECONDS)


# ---- reading ----

def milestones(video: PublishedVideo, rows: List[VideoStat]) -> Dict[str, Optional[VideoStat]]:
    """The numbers 24 hours, 7 days and 28 days after publishing, where a day near enough is stored."""
    result: Dict[str, Optional[VideoStat]] = {name: None for name in MILESTONES}
    if not video.published_at:
        return result
    published = video.published_at.date()
    for name, days in MILESTONES.items():
        target = published + timedelta(days=days)
        result[name] = next((row for row in rows
                             if target <= row.day <= target + timedelta(days=MILESTONE_SLACK_DAYS)), None)
    return result


# ---- YouTube Studio CSV ----

# Studio column names (lower case, without a trailing "(%)") and the field each fills
CSV_COLUMNS = (
    ("views", "views"),
    ("watch time (hours)", "watch_hours"),
    ("watch time (minutes)", "watch_minutes"),
    ("subscribers gained", "subscribers_gained"),
    ("subscribers", "subscribers_gained"),
    ("impressions click-through rate", "ctr_percent"),
    ("impressions", "impressions"),
    ("average view duration", "avg_view_seconds"),
    ("average percentage viewed", "avg_view_percent"),
    ("likes", "likes"),
    ("comments added", "comments"),
    ("comments", "comments"),
)
ADDITIVE = ("views", "watch_minutes", "subscribers_gained", "impressions", "likes", "comments")
DATE_FORMATS = ("%Y-%m-%d", "%b %d, %Y", "%d %b %Y", "%B %d, %Y", "%d/%m/%Y")
MAX_CSV_ROWS = 2000


def _number(text: str) -> Optional[float]:
    value = (text or "").strip().replace(",", "").rstrip("%").strip()
    if not value:
        return None
    try:
        return float(value)
    except ValueError:
        return None


def _duration_seconds(text: str) -> Optional[int]:
    value = (text or "").strip()
    if ":" in value:
        try:
            parts = [int(part) for part in value.split(":")]
        except ValueError:
            return None
        total = 0
        for part in parts:
            total = total * 60 + part
        return total
    number = _number(value)
    return None if number is None else int(round(number))


def _parse_date(text: str) -> Optional[date]:
    value = (text or "").strip()
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    return None


def _column_map(header: List[str]) -> Dict[int, str]:
    columns: Dict[int, str] = {}
    taken = set()
    for index, name in enumerate(header):
        lower = name.strip().lower()
        base = re.sub(r"\s*\(%\)$", "", lower)
        for prefix, field in CSV_COLUMNS:
            if prefix in (lower, base) and field not in taken:
                columns[index] = field
                taken.add(field)
                break
    return columns


def _row_values(row: List[str], columns: Dict[int, str]) -> Dict:
    values: Dict = {}
    for index, field in columns.items():
        cell = row[index] if index < len(row) else ""
        if field == "avg_view_seconds":
            values[field] = _duration_seconds(cell)
        elif field == "watch_hours":
            hours = _number(cell)
            values["watch_minutes"] = None if hours is None else int(round(hours * 60))
        elif field in ("ctr_percent", "avg_view_percent"):
            values[field] = _number(cell)
        else:
            number = _number(cell)
            values[field] = None if number is None else int(round(number))
    return values


def _running_totals(days: List[Tuple[date, Dict]]) -> List[Tuple[date, Dict]]:
    """Per-day numbers as totals to each day; averages weighted by views, CTR by impressions."""
    totals: Dict = {}
    weighted = {"avg_view_seconds": [0.0, 0.0], "avg_view_percent": [0.0, 0.0], "ctr_percent": [0.0, 0.0]}
    result = []
    for day, values in sorted(days, key=lambda item: item[0]):
        for field in ADDITIVE:
            if values.get(field) is not None:
                totals[field] = totals.get(field, 0) + values[field]
        for field, weight_field in (("avg_view_seconds", "views"), ("avg_view_percent", "views"),
                                    ("ctr_percent", "impressions")):
            if values.get(field) is not None and values.get(weight_field):
                weighted[field][0] += values[field] * values[weight_field]
                weighted[field][1] += values[weight_field]
        out = {field: totals.get(field) for field in ADDITIVE if field in totals}
        for field, (sum_, weight) in weighted.items():
            if weight:
                value = sum_ / weight
                out[field] = int(round(value)) if field == "avg_view_seconds" else round(value, 2)
        result.append((day, out))
    return result


def parse_studio_csv(text: str, video_id: str, default_day: date) -> List[Tuple[date, Dict]]:
    """
    The days and numbers in a YouTube Studio export ("Table data.csv" from
    Advanced mode). An export by date gives one row per day, which are added
    up into totals to each day (export from the day it was published so the
    totals are right). An export without dates gives the video's totals, stored
    on `default_day`. A "Content" column, when there is one, picks this video's rows.
    """
    rows = list(csv.reader(io.StringIO(text.lstrip("﻿"))))
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if len(rows) < 2:
        raise StatsImportError("The file has no rows. Export Table data from YouTube Studio's Advanced mode.")
    if len(rows) > MAX_CSV_ROWS:
        raise StatsImportError(f"The file has more than {MAX_CSV_ROWS} rows. Export one video at a time.")
    header = [cell.strip() for cell in rows[0]]
    columns = _column_map(header)
    if not columns:
        raise StatsImportError("No YouTube Studio columns found, such as Views or Impressions.")
    lower = [name.lower() for name in header]
    date_col = lower.index("date") if "date" in lower else None
    content_col = next((i for i, name in enumerate(lower) if name in ("content", "video")), None)
    body = rows[1:]
    if content_col is not None:
        body = [row for row in body if content_col < len(row) and row[content_col].strip() in (video_id, "Total")]
        if not any(row[content_col].strip() == video_id for row in body):
            raise StatsImportError(f"This file has no row for video {video_id}.")
        if date_col is None:
            # One row per video: this video's row is its totals
            body = [row for row in body if row[content_col].strip() == video_id]
    dated: List[Tuple[date, Dict]] = []
    total: Optional[Dict] = None
    for row in body:
        first = row[date_col].strip() if date_col is not None and date_col < len(row) else ""
        day = _parse_date(first) if date_col is not None else None
        if day:
            dated.append((day, _row_values(row, columns)))
        elif total is None:
            total = _row_values(row, columns)
    if dated:
        return _running_totals(dated)
    if total is not None and any(value is not None for value in total.values()):
        return [(default_day, {field: value for field, value in total.items() if value is not None})]
    raise StatsImportError("No rows with numbers found in the file.")
