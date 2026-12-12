"""
Published videos API (issue #201): link the YouTube videos a project became.
Anyone with access can list them; editors and owners link, change and unlink.
"""
import logging
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.api.video_schemas import (VideoChangeCreate, VideoChangeResponse, VideoLink, VideoListResponse,
                                   VideoResponse, VideoStatDay, VideoStatsImport, VideoStatsImported,
                                   VideoStatsResponse, VideoStatValues, VideoUpdate)
from app.models import PublishedVideo, User, VideoChange, VideoStat, get_db
from app.services import video_stats, youtube
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storyboards/{storyboard_id}/videos", tags=["videos"])

TYPED_FIELDS = ("title", "thumbnail_url", "published_at", "duration_seconds")


def video_response(video: PublishedVideo) -> VideoResponse:
    response = VideoResponse.model_validate(video)
    response.url = youtube.watch_url(video.video_id, video.kind)
    return response


def project_videos(storyboard_id: int, db: Session):
    """The project's videos: the main one first, then newest first."""
    return db.query(PublishedVideo).filter(PublishedVideo.storyboard_id == storyboard_id).order_by(
        PublishedVideo.is_main.desc(), PublishedVideo.published_at.desc().nullslast(), PublishedVideo.id.desc()
    ).all()


def make_main(video: PublishedVideo, db: Session) -> None:
    """This video becomes the project's main video; any other stops being it."""
    db.query(PublishedVideo).filter(
        PublishedVideo.storyboard_id == video.storyboard_id, PublishedVideo.id != video.id
    ).update({PublishedVideo.is_main: False})
    video.is_main = True


def get_project_video(storyboard_id: int, video_id: int, db: Session) -> PublishedVideo:
    video = db.query(PublishedVideo).filter(
        PublishedVideo.id == video_id, PublishedVideo.storyboard_id == storyboard_id
    ).first()
    if not video:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video not found")
    return video


@router.get("", response_model=VideoListResponse)
async def list_videos(storyboard_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The videos linked to a project, main video first."""
    await get_user_storyboard(storyboard_id, current_user, db)
    return {"videos": [video_response(video) for video in project_videos(storyboard_id, db)]}


@router.post("", response_model=VideoResponse, status_code=status.HTTP_201_CREATED)
async def link_video(storyboard_id: int, link: VideoLink, current_user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    """
    Link a YouTube video by URL or id. Its title and thumbnail are looked up;
    details typed in the request win over what the lookup found. The first
    video linked to a project becomes its main video.
    """
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    try:
        video_id, url_kind = youtube.parse_video_ref(link.url)
    except youtube.VideoRefError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error))

    existing = db.query(PublishedVideo).filter(
        PublishedVideo.storyboard_id == storyboard_id, PublishedVideo.platform == "youtube",
        PublishedVideo.video_id == video_id,
    ).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="That video is already linked to this project.")

    details = await youtube.fetch_video_details(video_id)
    video = PublishedVideo(
        storyboard_id=storyboard_id, platform="youtube", video_id=video_id,
        kind=link.kind or url_kind or "main", linked_by=current_user.id,
    )
    for field in TYPED_FIELDS:
        setattr(video, field, getattr(link, field) or getattr(details, field))
    has_main = db.query(PublishedVideo.id).filter(
        PublishedVideo.storyboard_id == storyboard_id, PublishedVideo.is_main.is_(True)
    ).first() is not None
    db.add(video)
    db.flush()
    if link.is_main or (link.is_main is None and not has_main):
        make_main(video, db)
    db.commit()
    db.refresh(video)
    logger.info("Video %s linked to storyboard %s by user %s", video_id, storyboard_id, current_user.id)
    return video_response(video)


@router.put("/{video_pk}", response_model=VideoResponse)
async def update_video(storyboard_id: int, video_pk: int, update: VideoUpdate,
                       current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Change a linked video's kind or details, or make it the main video."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    for field in TYPED_FIELDS:
        if field in update.model_fields_set:
            setattr(video, field, getattr(update, field))
    if update.kind:
        video.kind = update.kind
    if update.is_main:
        make_main(video, db)
    elif update.is_main is False:
        video.is_main = False
    db.commit()
    db.refresh(video)
    return video_response(video)


@router.delete("/{video_pk}", status_code=status.HTTP_204_NO_CONTENT)
async def unlink_video(storyboard_id: int, video_pk: int, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Unlink a video from the project (nothing changes on YouTube)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    db.delete(get_project_video(storyboard_id, video_pk, db))
    db.commit()


# ---- daily stats (issue #203) ----

def stats_response(video: PublishedVideo, db: Session) -> VideoStatsResponse:
    rows = db.query(VideoStat).filter(VideoStat.published_video_id == video.id).order_by(VideoStat.day).all()
    marks = video_stats.milestones(video, rows)
    changes = []
    for change in db.query(VideoChange).filter(VideoChange.published_video_id == video.id).order_by(
            VideoChange.day, VideoChange.id):
        item = VideoChangeResponse.model_validate(change)
        item.views_per_day_before, item.views_per_day_after = video_stats.change_effect(rows, change.day)
        changes.append(item)
    return VideoStatsResponse(
        video_id=video.id, published_at=video.published_at,
        days=[VideoStatDay.model_validate(row) for row in rows],
        milestones={name: VideoStatDay.model_validate(row) if row else None for name, row in marks.items()},
        can_fetch=bool(settings.YOUTUBE_API_KEY), changes=changes,
    )


@router.get("/{video_pk}/stats", response_model=VideoStatsResponse)
async def get_video_stats(storyboard_id: int, video_pk: int, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """The video's numbers by day, and at 24 hours, 7 days and 28 days after publishing."""
    await get_user_storyboard(storyboard_id, current_user, db)
    return stats_response(get_project_video(storyboard_id, video_pk, db), db)


@router.put("/{video_pk}/stats/{day}", response_model=VideoStatsResponse)
async def set_video_stats(storyboard_id: int, video_pk: int, day: date, values: VideoStatValues,
                          current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Type the numbers for a day, such as impressions and click-through rate from YouTube Studio."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    if day > datetime.now(timezone.utc).date():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="That day hasn't happened yet.")
    video_stats.record_stats(db, video, day, values.model_dump(include=values.model_fields_set), "manual")
    db.commit()
    return stats_response(video, db)


@router.delete("/{video_pk}/stats/{day}", response_model=VideoStatsResponse)
async def delete_video_stats(storyboard_id: int, video_pk: int, day: date,
                             current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Remove a day's numbers."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    deleted = db.query(VideoStat).filter(VideoStat.published_video_id == video.id, VideoStat.day == day).delete()
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No numbers stored for that day")
    db.commit()
    return stats_response(video, db)


@router.post("/{video_pk}/stats/import", response_model=VideoStatsImported)
async def import_video_stats(storyboard_id: int, video_pk: int, upload: VideoStatsImport,
                             current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Import a YouTube Studio CSV export; days already stored are updated."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    today = datetime.now(timezone.utc).date()
    try:
        days = video_stats.parse_studio_csv(upload.csv, video.video_id, upload.day or today)
    except video_stats.StatsImportError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error))
    days = [(day, values) for day, values in days if day <= today]
    if not days:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                            detail="Every day in the file is in the future.")
    for day, values in days:
        video_stats.record_stats(db, video, day, values, "csv")
    db.commit()
    logger.info("Imported %s days of stats for video %s", len(days), video.id)
    return VideoStatsImported(imported=len(days), first_day=days[0][0], last_day=days[-1][0])


@router.post("/{video_pk}/stats/refresh", response_model=VideoStatsResponse)
async def refresh_video_stats(storyboard_id: int, video_pk: int, current_user: User = Depends(get_current_user),
                              db: Session = Depends(get_db)):
    """
    Fetch today's public counts now rather than waiting for the daily job.
    Once today's counts are in, it answers from them without asking YouTube again.
    """
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    if not settings.YOUTUBE_API_KEY:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="This site has no YouTube API key, so type the numbers or import a CSV.")
    today = datetime.now(timezone.utc).date()
    fetched_today = db.query(VideoStat.id).filter(
        VideoStat.published_video_id == video.id, VideoStat.day == today, VideoStat.source == "youtube"
    ).first()
    if not fetched_today:
        stored, error = await video_stats.sync_public_stats(db, today, videos=[video])
        if error:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY,
                                detail="YouTube didn't answer. Try again later.")
        if not stored:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                detail="YouTube has no public numbers for this video. Is it private?")
    return stats_response(video, db)


# ---- title and thumbnail changes (issue #207) ----

@router.post("/{video_pk}/changes", response_model=VideoStatsResponse, status_code=status.HTTP_201_CREATED)
async def log_video_change(storyboard_id: int, video_pk: int, change: VideoChangeCreate,
                           current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Log a new title or thumbnail by hand. The video's title (or thumbnail
    link, when one is given) becomes the new one.
    """
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    today = datetime.now(timezone.utc).date()
    day = change.day or today
    if day > today:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="That day hasn't happened yet.")
    if change.field == "title":
        if not change.after:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Type the new title.")
        video_stats.log_change(db, video, day, "title", video.title, change.after[:255], "manual", change.note,
                               current_user.id)
        video.title = change.after[:255]
    else:
        if change.after and not change.after.startswith("https://"):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                                detail="The thumbnail must be an https:// link, or left empty.")
        video_stats.log_change(db, video, day, "thumbnail", video.thumbnail_url, change.after, "manual",
                               change.note, current_user.id)
        if change.after:
            video.thumbnail_url = change.after
        # The next sync records the new image rather than logging it again
        video.thumbnail_hash = None
    db.commit()
    return stats_response(video, db)


@router.delete("/{video_pk}/changes/{change_id}", response_model=VideoStatsResponse)
async def delete_video_change(storyboard_id: int, video_pk: int, change_id: int,
                              current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Remove a logged change (the video's details stay as they are)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    video = get_project_video(storyboard_id, video_pk, db)
    deleted = db.query(VideoChange).filter(VideoChange.id == change_id,
                                           VideoChange.published_video_id == video.id).delete()
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Change not found")
    db.commit()
    return stats_response(video, db)
