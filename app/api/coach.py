"""
Coach API (epic #636): a review of a project's script by the model on the
calling person's own key. Nothing runs without this call, and it always
spends the caller's key, never the project owner's.
"""
import logging
from typing import List, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_session_user
from app.api.script_checks import checks_response
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import CollaborationRole, User, get_db
from app.services import ai_gateway, ai_keys, coach

logger = logging.getLogger(__name__)

router = APIRouter(tags=["coach"])

NOT_CONNECTED = "Connect an AI on your profile to use Stanley."
OVER_LIMIT = "You've reached your monthly AI limit. Raise it on your profile to carry on."
TOO_MANY = "Too many requests. Wait a minute and try again."
UNREADABLE = "Your saved key can't be read any more. Add it again on your profile."
EMPTY_SCRIPT = "Write some of the script first, then ask for a review."
MIN_SCRIPT_CHARACTERS = 40
EMPTY_MESSAGE = "Write a message to Stanley first."


class ChatMessage(BaseModel):
    role: Literal["you", "coach"]
    text: str = Field(max_length=20000)


class ChatRequest(BaseModel):
    """The chat so far, as the browser keeps it, with where the cursor is in the script."""
    messages: List[ChatMessage] = Field(max_length=200)
    section: str = Field("", max_length=1000)
    selection: str = Field("", max_length=20000)


def ai_http_error(error: Exception) -> HTTPException:
    """The HTTP answer for anything the gateway raises, in words a person can act on."""
    if isinstance(error, ai_gateway.AiNotConnected):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=NOT_CONNECTED)
    if isinstance(error, ai_gateway.OverMonthlyLimit):
        return HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=OVER_LIMIT)
    if isinstance(error, ai_gateway.TooManyCalls):
        return HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=TOO_MANY)
    if isinstance(error, ai_keys.KeyUnreadable):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=UNREADABLE)
    if isinstance(error, ai_gateway.ProviderError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error))
    raise error


def _plan(db: Session, storyboard, user: User) -> dict:
    try:
        plan = coach.estimate(db, storyboard, user)
        models = [{"id": item["id"], "label": item["label"]} for item in ai_gateway.catalog.models_of(plan["provider"])]
        return {"connected": True, **plan, "models": models}
    except ai_gateway.AiNotConnected:
        return {"connected": False}


@router.get("/storyboards/{storyboard_id}/coach")
async def read_coach(storyboard_id: int, current_user: User = Depends(get_session_user),
                     db: Session = Depends(get_db)):
    """What the coach panel shows before a click: whether AI is connected, the model and the likely cost."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    role = get_storyboard_role(storyboard, current_user, db)
    context = coach.coach_context(db, storyboard)
    return {
        "available": ai_keys.available(),
        "can_review": role != CollaborationRole.VIEWER,
        "rubric": coach.rubric_list(),
        # The project owner's rules: the ones every review of this project is held to (issue #627)
        "rules": coach.channel_rules(context),
        "own_rules": storyboard.user_id == current_user.id,
        "learnings": bool(context.get("learnings")),
        "last_review": coach.last_review(db, storyboard),
        **_plan(db, storyboard, current_user),
    }


@router.post("/storyboards/{storyboard_id}/coach/review")
async def review(storyboard_id: int, current_user: User = Depends(get_session_user),
                 db: Session = Depends(get_db)):
    """Review the script now, on the caller's key. Returns the checks as the Checks tab reads them."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if len((storyboard.script_markdown or "").strip()) < MIN_SCRIPT_CHARACTERS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=EMPTY_SCRIPT)
    try:
        done = await coach.review_script(db, storyboard, current_user)
    except (ai_gateway.AiNotConnected, ai_gateway.OverMonthlyLimit, ai_gateway.TooManyCalls,
            ai_gateway.ProviderError, ai_keys.KeyUnreadable) as error:
        raise ai_http_error(error) from error
    return {**checks_response(db, storyboard, True), "last_review": coach.last_review(db, storyboard),
            "cost_microdollars": done.cost_microdollars, "model_label": done.model_label}


@router.post("/storyboards/{storyboard_id}/coach/chat")
async def chat(storyboard_id: int, body: ChatRequest, current_user: User = Depends(get_session_user),
               db: Session = Depends(get_db)):
    """Answer the latest chat message on the caller's key, with lines to add to the script when asked for."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    messages = [message.model_dump() for message in body.messages]
    turns = coach.chat_turns(messages)
    if not turns or turns[-1]["role"] != "you":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=EMPTY_MESSAGE)
    try:
        done = await coach.chat(db, storyboard, current_user, messages, body.section, body.selection)
    except (ai_gateway.AiNotConnected, ai_gateway.OverMonthlyLimit, ai_gateway.TooManyCalls,
            ai_gateway.ProviderError, ai_keys.KeyUnreadable) as error:
        raise ai_http_error(error) from error
    return {"answer": done.answer, "script": done.script, "model_label": done.model_label,
            "cost_microdollars": done.cost_microdollars}
