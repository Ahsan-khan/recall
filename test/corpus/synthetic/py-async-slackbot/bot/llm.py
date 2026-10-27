"""The one Claude client the bot shares across handlers."""
from anthropic import AsyncAnthropic

claude = AsyncAnthropic(max_retries=3)
