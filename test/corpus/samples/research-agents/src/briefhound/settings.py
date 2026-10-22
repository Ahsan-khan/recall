"""Runtime settings, read from the environment (prefix BRIEFHOUND_) and from .env."""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Every setting the service reads at start-up. The defaults suit local development."""

    model_config = SettingsConfigDict(env_prefix="BRIEFHOUND_", env_file=".env", extra="ignore")

    database_path: Path = Path("var/briefhound.sqlite3")
    library_dir: Path = Path("data/library")
    index_dir: Path = Path("var/library-index")

    # Report workflow (LangChain model names).
    planner_model: str = "claude-sonnet-4-5"
    notes_model: str = "claude-haiku-4-5"
    writer_model: str = "claude-sonnet-4-5"
    critic_model: str = "gpt-4.1"
    max_revisions: int = 2

    # Library search (LlamaIndex).
    library_model: str = "claude-haiku-4-5"
    embedding_model: str = "text-embedding-3-small"
    library_top_k: int = 6

    # Executive summary (Gemini), with a LiteLLM fallback.
    summary_model: str = "gemini-2.5-flash"
    summary_fallback_model: str = "anthropic/claude-haiku-4-5"

    # Small features that go through LiteLLM ("provider/model" names).
    fast_model: str = "anthropic/claude-haiku-4-5"
    fallback_models: list[str] = ["openai/gpt-4.1-mini", "gemini/gemini-2.5-flash"]
    llm_timeout_s: float = 60.0

    # Agents.
    citation_model: str = "anthropic:claude-haiku-4-5"
    crew_model: str = "anthropic/claude-sonnet-4-5"


settings = Settings()
