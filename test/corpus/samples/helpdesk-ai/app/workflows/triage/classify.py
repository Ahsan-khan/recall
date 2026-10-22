"""Triage step 1: urgency and category, from OpenAI in JSON mode."""

import logging

from pydantic import ValidationError

from app.clients import openai_client
from app.config import settings
from app.prompts import TRIAGE_SYSTEM, ticket_block
from app.schemas import Ticket, TicketClassification
from app.storage import incident_board

logger = logging.getLogger(__name__)

# Stored when the model's answer can't be read. "high" keeps the ticket near the top of the queue,
# so a person looks at it soon; nothing is dropped.
FALLBACK = TicketClassification(
    urgency="high", category="other", confidence=0.0, reason="Automatic triage failed; needs a person."
)


async def classify_ticket(ticket: Ticket) -> TicketClassification:
    """Ask the model for urgency and category. Never raises on a bad answer."""
    response = await openai_client.chat.completions.create(
        model=settings.triage_model,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": TRIAGE_SYSTEM + "\n## Open incidents\n" + incident_board.summary()},
            {"role": "user", "content": ticket_block(ticket)},
        ],
    )
    raw = response.choices[0].message.content or ""
    try:
        return TicketClassification.model_validate_json(raw)
    except ValidationError:
        logger.warning("Unreadable triage answer for ticket %s: %r", ticket.id, raw[:200])
        return FALLBACK
