"""
Performance dashboard API (issue #205): the user's published videos with
their numbers, grouped to compare kinds of video, and as a CSV.
"""
import csv
import io
from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.models import User, get_db
from app.services import performance

router = APIRouter(prefix="/performance", tags=["performance"])

Group = Literal["format", "series", "tag", "length", "hook"]
Metric = Literal["views_7d", "views_28d", "avg_view_percent", "ctr_percent", "subscribers_gained"]


@router.get("")
async def get_performance(group: Group = "format", metric: Metric = "views_28d",
                          current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Every project with a published main video and its numbers, and the
    groups' medians of `metric` against the channel's. Groups with fewer than
    five measured videos are marked `too_few`.
    """
    videos = performance.video_performance(db, current_user)
    channel, groups = performance.summarise(videos, group, metric)
    return {
        "group": group, "metric": metric, "channel_median": channel, "min_group_size": performance.MIN_GROUP_SIZE,
        "videos": [asdict(video) for video in videos], "groups": [asdict(g) for g in groups],
    }


@router.get("/export.csv")
async def export_performance(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The table as a CSV file."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    for row in performance.csv_rows(performance.video_performance(db, current_user)):
        writer.writerow(row)
    return Response(content=buffer.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="filmcolab_performance.csv"'})
