"""Settings from the environment."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    groq_model: str = os.environ.get("RELAY_GROQ_MODEL", "llama-3.3-70b-versatile")
    fallback_model: str = os.environ.get("RELAY_FALLBACK_MODEL", "meta-llama/llama-3.3-70b-instruct")
    rewrite_model: str = os.environ.get("RELAY_REWRITE_MODEL", "anthropic/claude-haiku-4.5")
    ollama_model: str = os.environ.get("RELAY_OLLAMA_MODEL", "llama3.1:8b")
    local_model: str = os.environ.get("RELAY_LOCAL_MODEL", "qwen2.5-7b-instruct")
    openrouter_key: str = os.environ.get("OPENROUTER_API_KEY", "")
    usage_db: str = os.environ.get("RELAY_USAGE_DB", "usage.sqlite3")


settings = Settings()
