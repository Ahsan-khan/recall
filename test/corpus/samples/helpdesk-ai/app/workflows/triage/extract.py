"""Triage step 2: structured fields (plan, invoice IDs, pay run date...) with the Responses API."""

from app.clients import openai_client
from app.config import settings
from app.prompts import EXTRACT_INSTRUCTIONS, PLAN_CATALOG, ticket_block
from app.schemas import Ticket, TicketFields


async def extract_ticket_fields(ticket: Ticket) -> TicketFields:
    """Pull out the fields routing and agents need. Anything the ticket doesn't state stays empty."""
    conversation = [{"role": "developer", "content": PLAN_CATALOG}]
    conversation.append({"role": "user", "content": ticket_block(ticket)})

    response = await openai_client.responses.parse(
        model=settings.extract_model,
        instructions=EXTRACT_INSTRUCTIONS,
        input=conversation,
        text_format=TicketFields,
    )
    return response.output_parsed or TicketFields()
