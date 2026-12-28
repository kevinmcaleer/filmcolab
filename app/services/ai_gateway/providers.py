"""
One call to one provider with one key (issue #159). Every adapter takes a
system prompt, a user prompt, a JSON schema and, for footage (issue #678), a
few small pictures, and returns the model's JSON text with the tokens it used. Errors are mapped to a `ProviderError` whose
message is safe to show: it never carries the key or the provider's raw reply.
"""
import logging
from dataclasses import dataclass
from typing import Callable, Optional, Sequence

import anthropic
import httpx

from app.services.ai_gateway import catalog

logger = logging.getLogger(__name__)

TIMEOUT = httpx.Timeout(120.0, connect=10.0)
MAX_OUTPUT_TOKENS = 16000
FALLBACK_BETA = "server-side-fallback-2026-07-01"
OPENAI_URL = "https://api.openai.com/v1"
OPENROUTER_URL = "https://openrouter.ai/api/v1"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta"

MESSAGES = {
    "bad_key": "{name} turned the key down. Check it on the AI settings page.",
    "no_credit": "{name} says this key is out of credit or over its limit. Top it up or raise the limit, then try again.",
    "busy": "{name} is busy. Wait a minute and try again.",
    "refused": "The model declined this request. Try another model on the AI settings page.",
    "too_long": "This is too long for the model. Choose a model with more room on the AI settings page.",
    "unreachable": "Couldn't reach {name}. Check your connection and try again.",
    "failed": "{name} couldn't finish this. Try again in a moment.",
}
NAMES = {"anthropic": "Anthropic", "openai": "OpenAI", "gemini": "Google", "openrouter": "OpenRouter"}


class ProviderError(Exception):
    """A provider call that did not produce an answer. `kind` is a key of MESSAGES."""

    def __init__(self, provider: str, kind: str):
        self.provider = provider
        self.kind = kind
        super().__init__(MESSAGES[kind].format(name=NAMES[provider]))


@dataclass(frozen=True)
class Picture:
    """A still sent with the prompt: base64 bytes, and a caption said just before it."""
    media_type: str
    data: str
    caption: str = ""


@dataclass
class Reply:
    text: str
    input_tokens: int
    output_tokens: int
    model: str


def _kind_of(status_code: int) -> str:
    if status_code in (401, 403):
        return "bad_key"
    if status_code == 402:
        return "no_credit"
    if status_code == 413:
        return "too_long"
    if status_code == 429:
        return "busy"
    return "failed"


# ---- Anthropic, through its SDK ----

def _anthropic_client(key: str) -> anthropic.AsyncAnthropic:
    return anthropic.AsyncAnthropic(api_key=key, timeout=120.0)


def _anthropic_content(prompt: str, pictures: Sequence[Picture]):
    if not pictures:
        return prompt
    content = [{"type": "text", "text": prompt}]
    for picture in pictures:
        if picture.caption:
            content.append({"type": "text", "text": picture.caption})
        content.append({"type": "image",
                        "source": {"type": "base64", "media_type": picture.media_type, "data": picture.data}})
    return content


def _anthropic_request(model: str, system: str, prompt: str, schema: dict, pictures: Sequence[Picture] = ()) -> dict:
    return {
        "model": model, "max_tokens": MAX_OUTPUT_TOKENS, "system": system,
        "messages": [{"role": "user", "content": _anthropic_content(prompt, pictures)}],
        "output_config": {"format": {"type": "json_schema", "schema": schema}},
    }


async def _anthropic_send(client, model: str, request: dict):
    if catalog.takes_fallbacks("anthropic", model):
        # A request the model's safety checks decline is re-run on the model Anthropic recommends
        return await client.beta.messages.create(betas=[FALLBACK_BETA], fallbacks="default", **request)
    return await client.messages.create(**request)


async def call_anthropic(key: str, model: str, system: str, prompt: str, schema: dict,
                         client_for: Callable = _anthropic_client, pictures: Sequence[Picture] = ()) -> Reply:
    client = client_for(key)
    try:
        message = await _anthropic_send(client, model, _anthropic_request(model, system, prompt, schema, pictures))
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as error:
        raise ProviderError("anthropic", "bad_key") from error
    except anthropic.RateLimitError as error:
        raise ProviderError("anthropic", "busy") from error
    except anthropic.APIStatusError as error:
        raise ProviderError("anthropic", _kind_of(error.status_code)) from error
    except anthropic.APIConnectionError as error:
        raise ProviderError("anthropic", "unreachable") from error
    if message.stop_reason == "refusal":
        raise ProviderError("anthropic", "refused")
    if message.stop_reason == "max_tokens":
        raise ProviderError("anthropic", "too_long")
    text = next((block.text for block in message.content if block.type == "text"), "")
    return Reply(text, message.usage.input_tokens, message.usage.output_tokens, message.model)


async def check_anthropic(key: str, client_for: Callable = _anthropic_client) -> None:
    try:
        await client_for(key).models.list(limit=1)
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as error:
        raise ProviderError("anthropic", "bad_key") from error
    except anthropic.APIStatusError as error:
        raise ProviderError("anthropic", _kind_of(error.status_code)) from error
    except anthropic.APIConnectionError as error:
        raise ProviderError("anthropic", "unreachable") from error


# ---- OpenAI, OpenRouter and Gemini, over HTTP ----

async def _send(provider: str, method: str, url: str, headers: dict, body: Optional[dict],
                transport: Optional[httpx.AsyncBaseTransport]) -> dict:
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, transport=transport) as client:
            response = await client.request(method, url, headers=headers, json=body)
    except httpx.HTTPError as error:
        raise ProviderError(provider, "unreachable") from error
    if response.status_code >= 400:
        logger.info("%s answered %s", provider, response.status_code)
        raise ProviderError(provider, _kind_of(response.status_code))
    try:
        return response.json()
    except ValueError as error:
        raise ProviderError(provider, "failed") from error


def _chat_content(prompt: str, pictures: Sequence[Picture]):
    if not pictures:
        return prompt
    content = [{"type": "text", "text": prompt}]
    for picture in pictures:
        if picture.caption:
            content.append({"type": "text", "text": picture.caption})
        content.append({"type": "image_url",
                        "image_url": {"url": f"data:{picture.media_type};base64,{picture.data}", "detail": "low"}})
    return content


def _chat_body(model: str, system: str, prompt: str, schema: dict, pictures: Sequence[Picture] = ()) -> dict:
    return {
        "model": model,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": _chat_content(prompt, pictures)}],
        "response_format": {"type": "json_schema",
                            "json_schema": {"name": "answer", "strict": True, "schema": schema}},
    }


def _chat_reply(provider: str, data: dict, model: str) -> Reply:
    try:
        choice = data["choices"][0]
        text = choice["message"].get("content") or ""
        usage = data.get("usage") or {}
    except (KeyError, IndexError, TypeError) as error:
        raise ProviderError(provider, "failed") from error
    if choice["message"].get("refusal") or choice.get("finish_reason") == "content_filter":
        raise ProviderError(provider, "refused")
    if choice.get("finish_reason") == "length":
        raise ProviderError(provider, "too_long")
    return Reply(text, int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0),
                 data.get("model") or model)


async def call_chat(provider: str, base_url: str, key: str, model: str, system: str, prompt: str, schema: dict,
                    transport: Optional[httpx.AsyncBaseTransport] = None, pictures: Sequence[Picture] = ()) -> Reply:
    """OpenAI's chat completions shape, which OpenRouter also speaks."""
    data = await _send(provider, "POST", f"{base_url}/chat/completions", {"Authorization": f"Bearer {key}"},
                       _chat_body(model, system, prompt, schema, pictures), transport)
    return _chat_reply(provider, data, model)


async def check_chat(provider: str, url: str, key: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
    await _send(provider, "GET", url, {"Authorization": f"Bearer {key}"}, None, transport)


def _gemini_schema(schema: dict) -> dict:
    """Gemini's schema has no `additionalProperties`; everything else passes through."""
    if isinstance(schema, dict):
        return {name: _gemini_schema(value) for name, value in schema.items() if name != "additionalProperties"}
    if isinstance(schema, list):
        return [_gemini_schema(item) for item in schema]
    return schema


def _gemini_reply(data: dict, model: str) -> Reply:
    candidates = data.get("candidates") or []
    if not candidates:
        raise ProviderError("gemini", "refused")
    candidate = candidates[0]
    reason = candidate.get("finishReason")
    if reason in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION"):
        raise ProviderError("gemini", "refused")
    if reason == "MAX_TOKENS":
        raise ProviderError("gemini", "too_long")
    parts = (candidate.get("content") or {}).get("parts") or []
    text = "".join(part.get("text", "") for part in parts if not part.get("thought"))
    usage = data.get("usageMetadata") or {}
    output = int(usage.get("candidatesTokenCount") or 0) + int(usage.get("thoughtsTokenCount") or 0)
    return Reply(text, int(usage.get("promptTokenCount") or 0), output, model)


def _gemini_parts(prompt: str, pictures: Sequence[Picture]) -> list:
    parts = [{"text": prompt}]
    for picture in pictures:
        if picture.caption:
            parts.append({"text": picture.caption})
        parts.append({"inlineData": {"mimeType": picture.media_type, "data": picture.data}})
    return parts


async def call_gemini(key: str, model: str, system: str, prompt: str, schema: dict,
                      transport: Optional[httpx.AsyncBaseTransport] = None, pictures: Sequence[Picture] = ()) -> Reply:
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": _gemini_parts(prompt, pictures)}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": _gemini_schema(schema)},
    }
    data = await _send("gemini", "POST", f"{GEMINI_URL}/models/{model}:generateContent",
                       {"x-goog-api-key": key}, body, transport)
    return _gemini_reply(data, model)


async def check_gemini(key: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
    await _send("gemini", "GET", f"{GEMINI_URL}/models?pageSize=1", {"x-goog-api-key": key}, None, transport)


# ---- one door for the gateway ----

async def call(provider: str, key: str, model: str, system: str, prompt: str, schema: dict,
               pictures: Sequence[Picture] = ()) -> Reply:
    if provider == "anthropic":
        return await call_anthropic(key, model, system, prompt, schema, pictures=pictures)
    if provider == "gemini":
        return await call_gemini(key, model, system, prompt, schema, pictures=pictures)
    base_url = OPENROUTER_URL if provider == "openrouter" else OPENAI_URL
    return await call_chat(provider, base_url, key, model, system, prompt, schema, pictures=pictures)


async def check_key(provider: str, key: str) -> None:
    """Ask the provider whether the key works, without spending anything. Raises ProviderError."""
    if provider == "anthropic":
        await check_anthropic(key)
    elif provider == "gemini":
        await check_gemini(key)
    elif provider == "openrouter":
        await check_chat(provider, f"{OPENROUTER_URL}/key", key)
    else:
        await check_chat(provider, f"{OPENAI_URL}/models", key)
