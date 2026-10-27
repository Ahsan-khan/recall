"""Gateway settings. Model names use LiteLLM's provider/model form."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    triage_model: str = os.environ.get("TRIAGE_MODEL", "anthropic/claude-haiku-4-5")
    triage_fallbacks: tuple[str, ...] = ("openai/gpt-4.1-mini", "gemini/gemini-2.5-flash")
    reply_model: str = os.environ.get("REPLY_MODEL", "anthropic/claude-sonnet-4-5")
    summary_model: str = os.environ.get("SUMMARY_MODEL", "openai/gpt-4.1-mini")
    redact_model: str = os.environ.get("REDACT_MODEL", "llama3.1:8b")
    usage_db: str = os.environ.get("USAGE_DB", "usage.sqlite3")


settings = Settings()
