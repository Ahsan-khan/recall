"""Settings, read once from the environment."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str
    vision_model: str
    text_model: str
    database_path: str
    slack_token: str
    digest_channel: str


def load_settings() -> Settings:
    return Settings(
        gemini_api_key=os.environ["GEMINI_API_KEY"],
        vision_model=os.environ.get("INKWELL_VISION_MODEL", "gemini-2.5-flash"),
        text_model=os.environ.get("INKWELL_TEXT_MODEL", "gemini-2.5-flash"),
        database_path=os.environ.get("INKWELL_DB", "inkwell.sqlite3"),
        slack_token=os.environ.get("SLACK_BOT_TOKEN", ""),
        digest_channel=os.environ.get("INKWELL_DIGEST_CHANNEL", "#notes"),
    )


settings = load_settings()
