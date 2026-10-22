"""Settings, read from the environment or a .env file (see .env.example)."""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="HELPDESK_", extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./helpdesk.db"

    # Provider keys use the SDKs' usual variable names, without our prefix.
    openai_api_key: str = Field(default="", validation_alias="OPENAI_API_KEY")
    anthropic_api_key: str = Field(default="", validation_alias="ANTHROPIC_API_KEY")

    # Models per step. Cheap and fast where a person checks the result anyway.
    triage_model: str = "gpt-5-mini"
    extract_model: str = "gpt-5-mini"
    escalation_model: str = "gpt-5"
    draft_model: str = "claude-sonnet-4-5"
    review_model: str = "claude-haiku-4-5"
    utility_model: str = "claude-haiku-4-5"

    oncall_webhook_url: str = ""
    digest_webhook_url: str = ""

    # Percentage of customers in the warm-tone arm of the "reply-tone-warm" experiment.
    reply_tone_warm_rollout: int = 50


settings = Settings()
