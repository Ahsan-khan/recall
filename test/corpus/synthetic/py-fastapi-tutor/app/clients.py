"""API clients, built once at import time so every request reuses the same connection pool."""
from openai import OpenAI

from app.config import settings

openai_client = OpenAI(timeout=settings.openai_timeout, max_retries=2)
