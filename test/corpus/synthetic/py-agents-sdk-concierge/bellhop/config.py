"""Settings from the environment."""

import os

AGENT_MODEL = os.environ.get("BELLHOP_AGENT_MODEL", "gpt-4.1")
ADK_MODEL = os.environ.get("BELLHOP_ADK_MODEL", "gemini-2.5-flash")
BUILDING_LOG_DIR = os.environ.get("BELLHOP_BUILDING_LOG_DIR", "/srv/harbour-house/building-log")
DB_PATH = os.environ.get("BELLHOP_DB", "bellhop.sqlite3")
