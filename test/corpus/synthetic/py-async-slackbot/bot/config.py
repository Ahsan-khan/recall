"""Settings from the environment."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    slack_bot_token: str = os.environ.get("SLACK_BOT_TOKEN", "")
    slack_app_token: str = os.environ.get("SLACK_APP_TOKEN", "")
    bugs_channel_id: str = os.environ.get("FERNBOT_BUGS_CHANNEL", "C0BUGS0000")
    summary_model: str = os.environ.get("FERNBOT_SUMMARY_MODEL", "claude-haiku-4-5")
    triage_model: str = os.environ.get("FERNBOT_TRIAGE_MODEL", "claude-haiku-4-5")
    agent_model: str = os.environ.get("FERNBOT_AGENT_MODEL", "claude-sonnet-4-5")
    max_agent_turns: int = int(os.environ.get("FERNBOT_MAX_TURNS", "6"))


settings = Settings()
