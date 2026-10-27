"""Settings, read once from the environment."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    answer_model: str = os.environ.get("DOCSMITH_ANSWER_MODEL", "gpt-4o-mini")
    grader_model: str = os.environ.get("DOCSMITH_GRADER_MODEL", "claude-sonnet-4-5")
    embedding_model: str = os.environ.get("DOCSMITH_EMBEDDING_MODEL", "text-embedding-3-small")
    chroma_dir: str = os.environ.get("DOCSMITH_CHROMA_DIR", ".chroma")
    history_db: str = os.environ.get("DOCSMITH_HISTORY_DB", "history.sqlite3")


settings = Settings()
