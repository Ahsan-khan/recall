"""/tldr and /polish: one Claude call each."""
from bot.config import settings
from bot.llm import claude
from bot.prompts import POLISH_TEMPLATE, PROMPTS, SUMMARY_HEADER


def format_transcript(messages) -> str:
    return "\n".join(f"{m.get('user', 'someone')}: {m.get('text', '')}" for m in messages if m.get("text"))


async def summarize_channel(slack, channel_id: str, channel_name: str, requester: str) -> str:
    history = await slack.conversations_history(channel=channel_id, limit=150)
    transcript = format_transcript(reversed(history["messages"]))
    header = SUMMARY_HEADER.format(channel=channel_name, requester=requester)
    response = await claude.messages.create(
        model=settings.summary_model,
        max_tokens=600,
        system=PROMPTS["summarize"],
        messages=[{"role": "user", "content": header + "\n\n" + transcript}],
    )
    return response.content[0].text


async def polish_announcement(draft: str, author: str) -> str:
    response = await claude.messages.create(
        model=settings.summary_model,
        max_tokens=800,
        system=PROMPTS["polish"],
        messages=[
            {"role": "user", "content": POLISH_TEMPLATE.format(author=author, draft=draft)},
        ],
    )
    return response.content[0].text.strip()
