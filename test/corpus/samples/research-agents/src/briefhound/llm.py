"""One small door to the language models for the simple features.

Everything here goes through LiteLLM, so when a provider is down the request falls back to the
next model in `settings.fallback_models` instead of failing.
"""

from __future__ import annotations

import logging

import litellm

from briefhound.settings import settings

logger = logging.getLogger(__name__)

# Let each provider ignore parameters it does not support (for example temperature on some models).
litellm.drop_params = True


def complete(
    system: str,
    prompt: str,
    *,
    model: str | None = None,
    temperature: float = 0.2,
    max_tokens: int = 1024,
) -> str:
    """Sends one system + user exchange and returns the reply text ("" when the model sends none)."""
    response = litellm.completion(
        model=model or settings.fast_model,
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
        fallbacks=settings.fallback_models,
        temperature=temperature,
        max_tokens=max_tokens,
        timeout=settings.llm_timeout_s,
    )
    text = response.choices[0].message.content or ""
    logger.debug("llm.complete model=%s chars=%d", response.model, len(text))
    return text
