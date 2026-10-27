"""Bug triage for #bugs, streamed so the reply appears while Claude is still writing."""
from bot.config import settings
from bot.llm import claude
from bot.prompts import PROMPTS, TRIAGE_TEMPLATE


async def triage_report(reporter: str, channel_id: str, report: str) -> str:
    parts: list[str] = []
    async with claude.messages.stream(
        model=settings.triage_model,
        max_tokens=400,
        system=PROMPTS["triage"],
        messages=[{"role": "user", "content": TRIAGE_TEMPLATE % (reporter, channel_id, report)}],
    ) as stream:
        async for text in stream.text_stream:
            parts.append(text)
    return "".join(parts).strip()
