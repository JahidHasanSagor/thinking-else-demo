"""The only module that talks to an LLM provider.

call_structured() is the single entry point the pipeline uses:
  - asks the provider for JSON matching a Pydantic schema (structured outputs),
  - validates it with Pydantic + optional business-rule checks,
  - on failure retries ONCE, feeding the validation error back to the model,
  - then raises LLMError (shown in the UI) instead of returning garbage,
  - caches successful responses in SQLite, keyed by everything that affects the output,
  - reports tokens, cost and latency.

Swapping to OpenAI means adding one provider class here; nothing else changes.
"""

from __future__ import annotations

import hashlib
import json
import time
from typing import Callable, Protocol, TypeVar

from pydantic import BaseModel, ValidationError

from . import store
from .config import settings
from .schemas import RunMeta

T = TypeVar("T", bound=BaseModel)
MAX_ATTEMPTS = 2  # first try + one retry


class LLMError(Exception):
    """A failure we show to the user verbatim."""


class Provider(Protocol):
    name: str

    def generate(self, system: str, user: str, schema: type[BaseModel]) -> tuple[str, int, int]:
        """Return (raw JSON text, input tokens, output tokens)."""


# ---------------------------------------------------------------------------
# Anthropic
# ---------------------------------------------------------------------------

class AnthropicProvider:
    name = "anthropic"

    def __init__(self, cfg: dict):
        import anthropic

        self._anthropic = anthropic
        self.cfg = cfg
        self.client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from the environment / .env

    def generate(self, system: str, user: str, schema: type[BaseModel]) -> tuple[str, int, int]:
        a = self._anthropic
        kwargs: dict = {}
        if self.cfg.get("fallbacks") == "default":
            # If the model declines for policy reasons, the API re-runs on a fallback model in the same call.
            kwargs = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        try:
            resp = self.client.beta.messages.create(
                model=self.cfg["model"],
                max_tokens=self.cfg["max_tokens"],
                system=system,
                messages=[{"role": "user", "content": user}],
                # Structured outputs: the API constrains the reply to this JSON schema.
                # transform_schema adapts Pydantic's schema to what the API accepts
                # (e.g. min/max move into descriptions; Pydantic still enforces them after).
                output_config={
                    "effort": self.cfg["effort"],
                    "format": {"type": "json_schema", "schema": a.transform_schema(schema)},
                },
                **kwargs,
            )
        except a.AuthenticationError as e:
            raise LLMError("Anthropic rejected the API key. Check ANTHROPIC_API_KEY in .env.") from e
        except a.RateLimitError as e:
            raise LLMError("Rate limited by the Anthropic API. Wait a moment and retry.") from e
        except a.BadRequestError as e:
            raise LLMError(f"Anthropic API rejected the request: {e.message}") from e
        except a.APIStatusError as e:
            raise LLMError(f"Anthropic API error {e.status_code}: {e.message}") from e
        except a.APIConnectionError as e:
            raise LLMError("Could not reach the Anthropic API (network).") from e

        if resp.stop_reason == "refusal":
            raise LLMError("The model declined to process this document.")
        if resp.stop_reason == "max_tokens":
            raise LLMError("The response hit max_tokens before finishing; raise llm.max_tokens in settings.yaml.")
        text = "".join(b.text for b in resp.content if b.type == "text")
        return text, resp.usage.input_tokens, resp.usage.output_tokens


# ---------------------------------------------------------------------------
# Fake (offline): lets the UI and tests run without an API key or cost.
# ---------------------------------------------------------------------------

class FakeProvider:
    name = "fake"

    def generate(self, system: str, user: str, schema: type[BaseModel]) -> tuple[str, int, int]:
        from . import fake_llm

        data = fake_llm.respond(schema.__name__, user)
        return json.dumps(data), len(user) // 4, 500


def get_provider() -> Provider:
    cfg = settings()["llm"]
    if cfg["provider"] == "fake":
        return FakeProvider()
    return AnthropicProvider(cfg)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def _cost(model: str, input_tokens: int, output_tokens: int) -> float:
    p = settings()["pricing"].get(model)
    if not p:
        return 0.0
    return (input_tokens * p["input"] + output_tokens * p["output"]) / 1_000_000


def _cache_key(provider: str, cfg: dict, system: str, user: str, schema: type[BaseModel], extra: str) -> str:
    # Anything that can change the output is part of the key, so editing a prompt,
    # the schema, the rubric or the model automatically invalidates old results.
    payload = json.dumps(
        {
            "provider": provider,
            "model": cfg["model"],
            "effort": cfg["effort"],
            "system": system,
            "user": user,
            "schema": schema.model_json_schema(),
            "extra": extra,
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def call_structured(
    *,
    system: str,
    user: str,
    schema: type[T],
    check: Callable[[T], None] | None = None,
    cache_extra: str = "",
    use_cache: bool = True,
) -> tuple[T, RunMeta]:
    """Get a validated `schema` instance from the LLM. `check` adds business rules (raise ValueError)."""
    cfg = settings()["llm"]
    provider = get_provider()
    model = cfg["model"] if provider.name != "fake" else "fake"
    key = _cache_key(provider.name, cfg, system, user, schema, cache_extra)

    if use_cache and (hit := store.cache_get(key)):
        obj = schema.model_validate_json(hit["response"])
        return obj, RunMeta(
            model=model,
            input_tokens=hit["input_tokens"],
            output_tokens=hit["output_tokens"],
            cost_usd=_cost(model, hit["input_tokens"], hit["output_tokens"]),
            latency_s=hit["latency_s"],
            cached=True,
        )

    in_tok = out_tok = 0
    start = time.perf_counter()
    prompt = user
    last_error = ""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        raw, i, o = provider.generate(system, prompt, schema)
        in_tok, out_tok = in_tok + i, out_tok + o
        if provider.name != "fake":
            # Logged per attempt, before validation: a reply that fails validation is still billed.
            store.record_usage(model, i, o, _cost(model, i, o), f"{schema.__name__} attempt {attempt}")
        try:
            obj = schema.model_validate_json(raw)
            if check:
                check(obj)
        except (ValidationError, ValueError) as e:
            last_error = str(e)
            # Retry once, telling the model exactly what was wrong.
            prompt = (
                f"{user}\n\n<previous_attempt_error>\nYour previous answer failed validation:\n"
                f"{last_error}\nReturn a corrected answer.\n</previous_attempt_error>"
            )
            continue

        latency = time.perf_counter() - start
        store.cache_put(key, obj.model_dump_json(), in_tok, out_tok, latency)
        return obj, RunMeta(
            model=model,
            input_tokens=in_tok,
            output_tokens=out_tok,
            cost_usd=_cost(model, in_tok, out_tok),
            latency_s=round(latency, 2),
            attempts=attempt,
        )

    raise LLMError(f"Output failed validation after {MAX_ATTEMPTS} attempts: {last_error[:500]}")
