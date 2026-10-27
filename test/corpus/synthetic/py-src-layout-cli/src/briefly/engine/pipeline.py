"""Runs one step of the briefly pipeline with Claude."""

import logging
import os
import time

from anthropic import Anthropic

from .prompts.actions import SYSTEM as ACTIONS_SYSTEM
from .prompts.email import SYSTEM as EMAIL_SYSTEM
from .prompts.summarize import SYSTEM as SUMMARIZE_SYSTEM

log = logging.getLogger(__name__)

MODEL = os.environ.get("BRIEFLY_MODEL", "claude-sonnet-4-5")
MAX_TOKENS = int(os.environ.get("BRIEFLY_MAX_TOKENS", "1500"))

client = Anthropic()

STEP_SYSTEMS = {
    "summarize": SUMMARIZE_SYSTEM,
    "actions": ACTIONS_SYSTEM,
    "email": EMAIL_SYSTEM,
}


def _call_model(system: str, user: str) -> str:
    response = client.messages.create(
        model=MODEL,
        max_tokens=MAX_TOKENS,
        system=system,
        messages=[{"role": "user", "content": user}],
    )
    return "".join(block.text for block in response.content if block.type == "text").strip()


def run_step(name: str, user_text: str) -> str:
    """Run one named step on the user's notes and return Claude's answer."""
    if name not in STEP_SYSTEMS:
        raise ValueError(f"Unknown step: {name}")
    started = time.perf_counter()
    answer = _call_model(STEP_SYSTEMS[name], f"<notes>\n{user_text}\n</notes>")
    log.info("step %s took %.1fs", name, time.perf_counter() - started)
    return answer


def available_models() -> list[str]:
    """Model ids this API key can use (for `briefly doctor`)."""
    return [model.id for model in client.models.list()]
