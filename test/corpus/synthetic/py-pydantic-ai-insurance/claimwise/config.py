"""Settings from the environment."""

import os

DB_PATH = os.environ.get("CLAIMWISE_DB", "claimwise.sqlite3")
EXTRACTION_MODEL = os.environ.get("CLAIMWISE_EXTRACTION_MODEL", "gpt-4o-mini")
PERIL_MODEL = os.environ.get("CLAIMWISE_PERIL_MODEL", "anthropic/claude-haiku-4-5")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
