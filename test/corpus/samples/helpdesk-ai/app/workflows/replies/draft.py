"""Reply step 2: Claude writes the first draft."""

from pathlib import Path

from app.clients import anthropic_client
from app.config import settings
from app.flags import flags
from app.prompts import BRAND_VOICE, SAFETY_RULES, STANDARD_TONE, WARM_TONE
from app.schemas import ReplyContext

PROMPTS_DIR = Path(__file__).parent / "prompts"
REPLY_SYSTEM = (PROMPTS_DIR / "reply_system.md").read_text(encoding="utf-8")


def pick_tone_guide(customer_id: int) -> str:
    """Experiment "reply-tone-warm": a stable share of customers gets the warmer tone guide."""
    if flags.in_variant("reply-tone-warm", customer_id):
        return WARM_TONE
    return STANDARD_TONE


def draft_request(ctx: ReplyContext) -> str:
    """The user turn: who the customer is, what happened before, the ticket, then the ask."""
    return (
        "<customer>\n"
        f"Name: {ctx.customer.name}\n"
        f"Company: {ctx.customer.company}\n"
        f"Plan: {ctx.customer.plan}, customer since {ctx.customer.since:%B %Y}\n"
        "</customer>\n\n"
        f"<earlier_tickets>\n{ctx.history}\n</earlier_tickets>\n\n"
        f"<ticket subject='{ctx.ticket.subject}'>\n{ctx.ticket.body}\n</ticket>\n\n"
        f"Write the reply to {ctx.customer.first_name}. {ctx.agent_name} will review it and send it."
    )


async def write_draft(ctx: ReplyContext) -> str:
    """Draft the reply. The system prompt is the drafting guide, voice, safety rules and tone guide."""
    system = "\n".join([REPLY_SYSTEM, BRAND_VOICE, SAFETY_RULES, pick_tone_guide(ctx.ticket.customer_id)])
    response = await anthropic_client.messages.create(
        model=settings.draft_model,
        max_tokens=1000,
        system=system,
        messages=[{"role": "user", "content": draft_request(ctx)}],
    )
    return "".join(block.text for block in response.content if block.type == "text")
