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
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.models import ChannelLearnings, User, get_db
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


class LearningsEdit(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)


def learnings_response(db: Session, user: User) -> dict:
    data = performance.build_learnings(performance.video_performance(db, user))
    generated = performance.learnings_text(data)
    edited = db.query(ChannelLearnings).filter(ChannelLearnings.user_id == user.id).first()
    return {
        # What agents are given: the user's wording when there is one
        "text": edited.text if edited else generated,
        "edited": edited is not None,
        "edited_at": edited.updated_at if edited else None,
        "generated_text": generated,
        "data": data,
    }


@router.get("/learnings")
async def get_learnings(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    The channel learnings for agents (issue #206): best and weakest formats,
    lengths and hook styles with sample sizes, and the top videos, as text and
    data. `text` is what agents get: the user's edited wording, or the summary.
    """
    return learnings_response(db, current_user)


@router.put("/learnings")
async def edit_learnings(edit: LearningsEdit, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """Send agents this wording instead of the summary built from the numbers."""
    row = db.query(ChannelLearnings).filter(ChannelLearnings.user_id == current_user.id).first()
    if row is None:
        row = ChannelLearnings(user_id=current_user.id, text=edit.text.strip())
        db.add(row)
    else:
        row.text = edit.text.strip()
    db.commit()
    return learnings_response(db, current_user)


@router.delete("/learnings")
async def reset_learnings(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Go back to the summary built from the numbers."""
    db.query(ChannelLearnings).filter(ChannelLearnings.user_id == current_user.id).delete()
    db.commit()
    return learnings_response(db, current_user)
