"""Settings from the environment."""

import os

ANALYST_MODEL = os.environ.get("LAUNCHPAD_ANALYST_MODEL", "openai/gpt-4o")
WRITER_MODEL = os.environ.get("LAUNCHPAD_WRITER_MODEL", "openai/gpt-4o")
DB_PATH = os.environ.get("LAUNCHPAD_DB", "launchpad.sqlite3")
BRIEFS_DIR = os.environ.get("LAUNCHPAD_BRIEFS_DIR", "briefs")
MARKET_DATA = os.environ.get("LAUNCHPAD_MARKET_DATA", "data/competitors.json")
