"""The weekly digest for support leads, posted to #support-leads every Monday at 08:00 UTC."""

from datetime import date, timedelta

from app.config import settings
from app.llm import complete
from app.notify import post_to_slack
from app.storage import weekly_stats

DIGEST_SYSTEM = """You write the weekly support digest for Tallyfern's support leads. They read it in Slack
on Monday morning and should be done in two minutes.

Write four short sections:
1. *Headline*: one sentence on how the week went, built around the single most important number.
2. *What changed*: up to three bullets comparing the week with the 4-week average. Skip changes under 10%.
3. *Themes*: the top three ticket categories, each with its count and one example subject.
4. *Watch list*: open escalations, and any category that grew two weeks in a row.

Rules:
- Use only the numbers you are given. Never estimate, and don't round in a way that changes the meaning.
- Slack formatting only: *bold* and "- " bullets. No tables and no headings.
- Name customers by company only, never by person.
"""


def last_full_week(today: date) -> tuple[date, date]:
    """Monday and Sunday of the week before the one `today` is in."""
    start = today - timedelta(days=today.weekday() + 7)
    return start, start + timedelta(days=6)


async def send_weekly_digest() -> None:
    """Scheduled job (app/main.py): gather last week's numbers and have Claude write the digest."""
    start, end = last_full_week(date.today())
    stats = await weekly_stats(start, end)
    digest = await complete(
        DIGEST_SYSTEM,
        f"Week: {start:%b %d} to {end:%b %d, %Y}\n\n"
        f"Numbers:\n{stats.numbers_table()}\n\n"
        f"Tickets per category:\n{stats.themes_table()}\n\n"
        f"Open escalations:\n{stats.escalation_lines()}",
        max_tokens=1200,
    )
    await post_to_slack(settings.digest_webhook_url, f"*Support digest, week of {start:%b %d}*\n\n{digest}")
