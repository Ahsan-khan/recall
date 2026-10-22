"""One-shot Claude calls for the small features (weekly digest, sentiment tags).

The workflows under app/workflows/ call the SDKs directly, because they need more control (JSON mode,
structured output, several messages). Everything that is just "a system prompt and a question" goes
through complete().
"""

from app.clients import anthropic_client
from app.config import settings


async def complete(system: str, user: str, *, max_tokens: int = 1024, model: str | None = None) -> str:
    """Send one system prompt and one user message to Claude and return the text of the answer."""
    response = await anthropic_client.messages.create(
        model=model or settings.utility_model,
        max_tokens=max_tokens,
        system=system,
        messages=[{"role": "user", "content": user}],
    )
    return "".join(block.text for block in response.content if block.type == "text").strip()
