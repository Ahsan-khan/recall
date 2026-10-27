"""Settings from the environment. Model ids are Bedrock inference profile ids."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    aws_region: str = os.environ.get("AWS_REGION", "us-east-1")
    extract_model_id: str = os.environ.get("EXTRACT_MODEL_ID", "us.anthropic.claude-sonnet-4-5-20250929-v1:0")
    summary_model_id: str = os.environ.get("SUMMARY_MODEL_ID", "us.anthropic.claude-haiku-4-5-20251001-v1:0")
    fraud_model: str = os.environ.get("FRAUD_MODEL", "mistral-large-latest")
    letter_model: str = os.environ.get("LETTER_MODEL", "command-a-03-2025")
    review_queue_url: str = os.environ.get("REVIEW_QUEUE_URL", "")
    forms_bucket: str = os.environ.get("FORMS_BUCKET", "harbor-claim-forms")
    database_path: str = os.environ.get("CLAIMS_DB", "claims.sqlite3")


settings = Settings()
