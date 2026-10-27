"""Settings from the environment."""

import os

STORAGE_DIR = os.environ.get("PAGEKEEPER_STORAGE", "storage")
ANSWER_MODEL = os.environ.get("PAGEKEEPER_ANSWER_MODEL", "gpt-4o-mini")
HELPER_MODEL = os.environ.get("PAGEKEEPER_HELPER_MODEL", "gpt-4o-mini")
FEEDBACK_DB = os.environ.get("PAGEKEEPER_FEEDBACK_DB", "feedback.sqlite3")
