"""Settings read once from the environment."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    tutor_model: str = os.environ.get("PIP_TUTOR_MODEL", "gpt-4o-mini")
    quiz_model: str = os.environ.get("PIP_QUIZ_MODEL", "gpt-4o-2024-08-06")
    report_model: str = os.environ.get("PIP_REPORT_MODEL", "gpt-4o-mini")
    openai_timeout: float = float(os.environ.get("PIP_OPENAI_TIMEOUT", "30"))
    database_path: str = os.environ.get("PIP_DB", "pip.sqlite3")
    seed_quizzes: bool = os.environ.get("PIP_SEED_QUIZZES") == "1"


settings = Settings()
