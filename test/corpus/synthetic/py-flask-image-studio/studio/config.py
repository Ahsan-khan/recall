"""Configuration from the environment."""
import os
from pathlib import Path

OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")

IMAGE_MODEL = os.environ.get("STUDIO_IMAGE_MODEL", "gpt-image-1")
CAPTION_MODEL = os.environ.get("STUDIO_CAPTION_MODEL", "gpt-4o-mini")
REVIEW_MODEL = os.environ.get("STUDIO_REVIEW_MODEL", "claude-haiku-4-5")

MEDIA_DIR = Path(os.environ.get("STUDIO_MEDIA_DIR", "media"))
DATABASE = os.environ.get("STUDIO_DB", "studio.sqlite3")
WORKERS = int(os.environ.get("STUDIO_WORKERS", "2"))

ALLOWED_SIZES = ("1024x1024", "1024x1536", "1536x1024")
CAPTION_TONES = ("playful", "poetic", "plain")
