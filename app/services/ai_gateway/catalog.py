"""
The models FilmColab offers for each provider, with their list prices
(models.json beside this file). A job asks for a "deep" or a "quick" model;
which model that is comes from the user's saved choice, else the default here.
"""
import json
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

TIERS = ("deep", "quick")
MILLION = 1_000_000


@lru_cache(maxsize=1)
def _catalog() -> dict:
    with open(Path(__file__).with_name("models.json"), encoding="utf-8") as handle:
        return json.load(handle)["providers"]


def models_of(provider: str) -> List[dict]:
    return _catalog()[provider]["models"]


def default_model(provider: str, tier: str) -> str:
    return _catalog()[provider][tier]


def model_info(provider: str, model: str) -> Optional[dict]:
    return next((item for item in models_of(provider) if item["id"] == model), None)


def offered(provider: str, model: Optional[str]) -> bool:
    return bool(model) and model_info(provider, model) is not None


def label_of(provider: str, model: str) -> str:
    info = model_info(provider, model)
    return info["label"] if info else model


def cost_microdollars(provider: str, model: str, input_tokens: int, output_tokens: int) -> int:
    """List-price cost of a call in millionths of a dollar; 0 for a model with no listed price."""
    info = model_info(provider, model)
    if info is None:
        return 0
    return round(input_tokens * info["input"] + output_tokens * info["output"])


def takes_fallbacks(provider: str, model: str) -> bool:
    info = model_info(provider, model)
    return bool(info and info.get("fallbacks"))
