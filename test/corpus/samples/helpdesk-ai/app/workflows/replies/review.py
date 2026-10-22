"""Reply step 3: a second model checks the draft against the support policy before an agent sees it."""

import logging
from pathlib import Path

from pydantic import ValidationError

from app.clients import anthropic_client
from app.config import settings
from app.prompts import REVIEW_SYSTEM, SAFETY_RULES
from app.schemas import DraftReview, ReplyContext
from app.storage import get_setting

logger = logging.getLogger(__name__)

PROMPTS_DIR = Path(__file__).parent / "prompts"
POLICY = (PROMPTS_DIR / "policy.md").read_text(encoding="utf-8")


def review_request(ctx: ReplyContext) -> str:
    """The user turn: the customer's message and the draft to check."""
    return (
        f"<customer_message>\n{ctx.ticket.body}\n</customer_message>\n\n"
        f"<draft>\n{ctx.draft}\n</draft>\n\n"
        "Check the draft and answer with the JSON object only."
    )


async def review_draft(ctx: ReplyContext) -> DraftReview:
    """The reviewer's verdict. An unreadable answer counts as "fix", so a person always takes a look."""
    # Support leads add short-lived rules in Settings ("Don't mention the Q4 price change yet").
    house_rules = await get_setting("qa.house_rules", default="None.")
    response = await anthropic_client.messages.create(
        model=settings.review_model,
        max_tokens=800,
        system=(
            REVIEW_SYSTEM
            + "\n<policy>\n"
            + POLICY
            + "</policy>\n\n<house_rules>\n"
            + house_rules
            + "\n</house_rules>\n\n"
            + SAFETY_RULES
        ),
        messages=[{"role": "user", "content": review_request(ctx)}],
    )
    raw = "".join(block.text for block in response.content if block.type == "text")
    try:
        return DraftReview.model_validate_json(raw)
    except ValidationError:
        logger.warning("Unreadable review answer for ticket %s", ctx.ticket.id)
        return DraftReview(verdict="fix")
