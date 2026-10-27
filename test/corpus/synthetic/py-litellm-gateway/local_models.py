"""Models on the support team's own GPU box (Ollama). Text with personal data never leaves the building."""

from pathlib import Path

import ollama

from config import settings

REDACT_SYSTEM = (Path(__file__).parent / "prompts" / "redact.md").read_text(encoding="utf-8")


def redact_pii(text: str) -> str:
    response = ollama.Client(host="http://localhost:11434").chat(
        model=settings.redact_model,
        messages=[
            {"role": "system", "content": REDACT_SYSTEM},
            {"role": "user", "content": text},
        ],
        options={"temperature": 0},
    )
    return response["message"]["content"]


def warm_up() -> None:
    """Pull the model if it is missing and load it into memory, so the first request is fast."""
    installed = {m.model for m in ollama.list().models}
    if settings.redact_model not in installed:
        ollama.pull(settings.redact_model)
    ollama.chat(
        model=settings.redact_model,
        messages=[{"role": "user", "content": "This is a warm-up request. Reply with the single word ready."}],
        keep_alive="30m",
    )
