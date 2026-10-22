"""The shared API clients. Import these instead of making new ones, so timeouts and retries match."""

from anthropic import AsyncAnthropic
from openai import AsyncOpenAI

from app.config import settings

openai_client = AsyncOpenAI(api_key=settings.openai_api_key or None, timeout=30.0, max_retries=2)
anthropic_client = AsyncAnthropic(api_key=settings.anthropic_api_key or None, timeout=60.0, max_retries=2)
