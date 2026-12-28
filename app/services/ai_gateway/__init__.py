"""
The AI gateway (issue #159): the only code that takes a user's key out of
storage and calls a provider with it. A call always spends the key of the
person who started it, stops at their monthly limit, and is written to the
usage record. Server environment keys are never used.
"""
import json
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import List, Optional, Sequence

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import AiProviderKey, AiSettings, AiUsage, User
from app.services import ai_keys
from app.services.ai_gateway import catalog, providers
from app.services.ai_gateway.providers import Picture, ProviderError
from app.services.rate_limit import check_rate
from config.settings import settings

logger = logging.getLogger(__name__)

TONES = ("gentle", "direct")
CENT = 10_000   # microdollars
# A rough count for an estimate before a call: about four characters to a token
CHARS_PER_TOKEN = 4
# A small still (about 512 pixels on its long side) costs a few hundred tokens with
# every provider; this errs high so an estimate is not a surprise (issue #678)
TOKENS_PER_PICTURE = 400

__all__ = ["AiNotConnected", "OverMonthlyLimit", "TooManyCalls", "ProviderError", "Picture", "Result", "Choice",
           "complete", "estimate_microdollars", "choice_for", "settings_of", "settings_dict",
           "change_settings", "spent_this_month", "usage_summary"]


class AiNotConnected(Exception):
    """The person has no key to spend."""


class OverMonthlyLimit(Exception):
    """This month's estimated spend has reached the person's own limit."""


class TooManyCalls(Exception):
    """More AI calls in a minute than one person may start."""


@dataclass
class Choice:
    provider: str
    model: str
    key: AiProviderKey


@dataclass
class Result:
    data: dict
    provider: str
    model: str
    model_label: str
    cost_microdollars: int


# ---- the person's choices ----

def settings_of(db: Session, user_id: int) -> AiSettings:
    """The person's saved choices, or unsaved defaults."""
    row = db.query(AiSettings).filter(AiSettings.user_id == user_id).first()
    return row or AiSettings(user_id=user_id, monthly_cap_cents=settings.AI_DEFAULT_MONTHLY_CAP_CENTS, tone="direct")


def _provider_in_use(saved: AiSettings, keys: List[AiProviderKey]) -> Optional[str]:
    held = {row.provider for row in keys}
    if saved.provider in held:
        return saved.provider
    return next((name for name in ai_keys.PROVIDERS if name in held), None)


def _model_for(saved: AiSettings, provider: str, tier: str) -> str:
    wanted = saved.deep_model if tier == "deep" else saved.quick_model
    # A saved model belongs to the provider it was chosen for; one no longer offered falls back
    if saved.provider == provider and catalog.offered(provider, wanted):
        return wanted
    return catalog.default_model(provider, tier)


def choice_for(db: Session, user: User, tier: str) -> Choice:
    """Which provider, model and key a call of this tier would use. Raises AiNotConnected."""
    keys = ai_keys.keys_of(db, user.id)
    saved = settings_of(db, user.id)
    provider = _provider_in_use(saved, keys)
    if provider is None or not ai_keys.available():
        raise AiNotConnected()
    key = next(row for row in keys if row.provider == provider)
    return Choice(provider, _model_for(saved, provider, tier), key)


def settings_dict(db: Session, user: User) -> dict:
    saved = settings_of(db, user.id)
    keys = ai_keys.keys_of(db, user.id)
    provider = _provider_in_use(saved, keys)
    return {
        "provider": provider,
        "deep_model": _model_for(saved, provider, "deep") if provider else None,
        "quick_model": _model_for(saved, provider, "quick") if provider else None,
        "monthly_cap_cents": saved.monthly_cap_cents,
        "tone": saved.tone,
        "models": catalog.models_of(provider) if provider else [],
    }


def change_settings(db: Session, user: User, changes: dict) -> AiSettings:
    """Save the given choices; a model must be one offered for the provider. Commits."""
    saved = settings_of(db, user.id)
    for name in ("provider", "deep_model", "quick_model", "monthly_cap_cents", "tone"):
        if name in changes and changes[name] is not None:
            setattr(saved, name, changes[name])
    db.add(saved)
    db.commit()
    db.refresh(saved)
    return saved


# ---- spending ----

def _month_start(now: datetime) -> datetime:
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def spent_this_month(db: Session, user_id: int, now: Optional[datetime] = None) -> int:
    """Estimated spend since the first of the month, in microdollars."""
    start = _month_start(now or datetime.now(timezone.utc))
    total = db.query(func.coalesce(func.sum(AiUsage.cost_microdollars), 0)) \
        .filter(AiUsage.user_id == user_id, AiUsage.created_at >= start).scalar()
    return int(total or 0)


def usage_summary(db: Session, user_id: int, now: Optional[datetime] = None) -> dict:
    start = _month_start(now or datetime.now(timezone.utc))
    rows = db.query(AiUsage.task, func.count(AiUsage.id)) \
        .filter(AiUsage.user_id == user_id, AiUsage.created_at >= start).group_by(AiUsage.task).all()
    return {"spent_microdollars": spent_this_month(db, user_id, now),
            "calls": {task: count for task, count in rows}}


def estimate_microdollars(choice: Choice, system: str, prompt: str, expected_output_tokens: int,
                          pictures: int = 0) -> int:
    """What a call is likely to cost at list prices, before it is made."""
    input_tokens = (len(system) + len(prompt)) // CHARS_PER_TOKEN + pictures * TOKENS_PER_PICTURE
    return catalog.cost_microdollars(choice.provider, choice.model, input_tokens, expected_output_tokens)


def _check_allowed(db: Session, user: User) -> None:
    if not check_rate(f"ai:{user.id}", settings.AI_CALLS_PER_MINUTE, 60):
        raise TooManyCalls()
    cap = settings_of(db, user.id).monthly_cap_cents * CENT
    if spent_this_month(db, user.id) >= cap:
        raise OverMonthlyLimit()


def _record(db: Session, user: User, choice: Choice, reply: providers.Reply, task: str,
            storyboard_id: Optional[int]) -> int:
    cost = catalog.cost_microdollars(choice.provider, choice.model, reply.input_tokens, reply.output_tokens)
    db.add(AiUsage(user_id=user.id, storyboard_id=storyboard_id, provider=choice.provider, model=choice.model,
                   task=task, input_tokens=reply.input_tokens, output_tokens=reply.output_tokens,
                   cost_microdollars=cost))
    ai_keys.note_use(db, choice.key, task)
    return cost


def _parsed(provider: str, text: str) -> dict:
    try:
        data = json.loads(text)
    except ValueError as error:
        raise ProviderError(provider, "failed") from error
    if not isinstance(data, dict):
        raise ProviderError(provider, "failed")
    return data


async def complete(db: Session, user: User, task: str, system: str, prompt: str, schema: dict,
                   tier: str = "deep", storyboard_id: Optional[int] = None,
                   pictures: Sequence[Picture] = ()) -> Result:
    """
    Ask the calling person's model for an answer in the given JSON shape,
    with any pictures sent after the prompt.
    Raises AiNotConnected, OverMonthlyLimit, TooManyCalls or ProviderError.
    """
    choice = choice_for(db, user, tier)
    _check_allowed(db, user)
    secret = ai_keys.reveal(db, choice.key)
    reply = await providers.call(choice.provider, secret, choice.model, system, prompt, schema, pictures=pictures)
    cost = _record(db, user, choice, reply, task, storyboard_id)
    logger.info("AI %s for user %s on %s: %s in, %s out", task, user.id, choice.model,
                reply.input_tokens, reply.output_tokens)
    return Result(_parsed(choice.provider, reply.text), choice.provider, choice.model,
                  catalog.label_of(choice.provider, choice.model), cost)
