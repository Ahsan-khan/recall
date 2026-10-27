"""Settings from the environment."""

import os

PLANNER_MODEL = os.environ.get("WAYFARER_PLANNER_MODEL", "claude-sonnet-4-5")
CONCIERGE_MODEL = os.environ.get("WAYFARER_CONCIERGE_MODEL", "gpt-4o")
DATA_DIR = os.environ.get("WAYFARER_DATA_DIR", "data")
DB_PATH = os.environ.get("WAYFARER_DB", "wayfarer.sqlite3")
