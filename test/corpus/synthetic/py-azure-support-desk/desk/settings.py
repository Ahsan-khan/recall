"""Settings. The deployment name is the model as Azure knows it."""
import os
from dataclasses import dataclass, field


@dataclass
class Settings:
    deployment: str = "gpt-4o-support"
    classifier_deployment: str = "gpt-4o-mini-triage"
    api_version: str = "2024-10-21"
    endpoint: str = field(default_factory=lambda: os.environ.get("AZURE_OPENAI_ENDPOINT", ""))
    database: str = field(default_factory=lambda: os.environ.get("DESK_DB", "desk.sqlite3"))
    engineers_webhook: str = field(default_factory=lambda: os.environ.get("DESK_ENGINEERS_WEBHOOK", ""))


settings = Settings()
