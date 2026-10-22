"""Ticket triage, run as a background task right after intake (app/api/inbound.py)."""

import logging

from app.schemas import Ticket, TriageResult
from app.storage import save_triage
from app.workflows.escalation import escalate_ticket
from app.workflows.triage.classify import classify_ticket
from app.workflows.triage.extract import extract_ticket_fields
from app.workflows.triage.routing import route_ticket

logger = logging.getLogger(__name__)


async def run_triage(ticket: Ticket) -> TriageResult:
    """Classify the ticket, extract its fields, route it, and page on-call when routing says so."""
    classification = await classify_ticket(ticket)
    fields = await extract_ticket_fields(ticket)
    decision = route_ticket(classification, fields)
    await save_triage(ticket.id, classification, fields, decision)
    logger.info(
        "Ticket %s: %s/%s -> %s (P%s)",
        ticket.id,
        classification.urgency,
        classification.category,
        decision.queue,
        decision.priority,
    )

    if decision.page_oncall:
        await escalate_ticket(ticket.id, reason=f"Paged by triage: {classification.reason}")
    return TriageResult(ticket_id=ticket.id, classification=classification, fields=fields, decision=decision)
