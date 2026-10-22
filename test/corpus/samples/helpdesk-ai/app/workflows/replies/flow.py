"""Reply drafting, run as a background task when an agent asks for a draft (app/api/tickets.py).

Nothing here sends email: the result is stored as a draft that an agent edits and sends.
"""

import logging

from app.schemas import ReplyContext
from app.storage import get_customer_profile, recent_tickets, save_draft
from app.workflows.replies.draft import write_draft
from app.workflows.replies.review import review_draft

logger = logging.getLogger(__name__)

SIGNATURE = "{agent_name}\nTallyfern Support"


async def load_customer_history(ctx: ReplyContext) -> None:
    """Step 1: the customer's profile and their last five tickets, one line each."""
    ctx.customer = await get_customer_profile(ctx.ticket.customer_id)
    earlier = await recent_tickets(ctx.ticket.customer_id, exclude=ctx.ticket.id, limit=5)
    lines = [f"- #{t.id} ({t.created_at:%Y-%m-%d}, {t.status}): {t.subject}" for t in earlier]
    ctx.history = "\n".join(lines) if lines else "No earlier tickets."


def finalize_draft(ctx: ReplyContext) -> None:
    """Step 4: decide what the agent sees. A blocked draft is kept, but flagged for a rewrite."""
    if ctx.review is None or ctx.review.verdict == "block":
        ctx.status = "needs_rewrite"
    elif ctx.review.verdict == "fix":
        ctx.status = "needs_edits"
    else:
        ctx.status = "ready"
    ctx.final_text = ctx.draft.strip() + "\n\n" + SIGNATURE.format(agent_name=ctx.agent_name)


async def run_reply_flow(ctx: ReplyContext) -> ReplyContext:
    """Draft a reply to ctx.ticket and store it for the agent."""
    await load_customer_history(ctx)
    ctx.draft = await write_draft(ctx)
    ctx.review = await review_draft(ctx)
    finalize_draft(ctx)
    await save_draft(ctx)
    logger.info("Draft for ticket %s stored as %s", ctx.ticket.id, ctx.status)
    return ctx
