"""Inbound email webhook. Our mail provider posts every email sent to support@tallyfern.example here."""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Form

from app.email_utils import parse_sender, strip_quoted_reply
from app.features.sentiment import record_sentiment
from app.storage import add_message, create_ticket, find_ticket_by_email_id, upsert_customer
from app.workflows.triage.pipeline import run_triage

router = APIRouter(prefix="/webhooks", tags=["webhooks"])


@router.post("/inbound-email", status_code=202)
async def inbound_email(
    background_tasks: BackgroundTasks,
    sender: Annotated[str, Form(alias="from")],
    subject: Annotated[str, Form()],
    text: Annotated[str, Form()],
    message_id: Annotated[str, Form(alias="Message-Id")],
    in_reply_to: Annotated[str | None, Form(alias="In-Reply-To")] = None,
) -> dict[str, int | bool]:
    """Intake: store the email as a new ticket or as a reply on its ticket, then hand off to the AI.

    The provider retries anything that isn't a 2xx, so the slow work runs after the response.
    """
    body = strip_quoted_reply(text)
    name, email = parse_sender(sender)
    customer = await upsert_customer(email=email, name=name)

    ticket = await find_ticket_by_email_id(in_reply_to) if in_reply_to else None
    is_new_ticket = ticket is None
    if ticket is None:
        ticket = await create_ticket(customer, subject=subject.strip() or "(no subject)", body=body)

    message_db_id = await add_message(ticket.id, author="customer", body=body, email_message_id=message_id)
    background_tasks.add_task(record_sentiment, message_db_id, body)
    if is_new_ticket:
        background_tasks.add_task(run_triage, ticket)
    return {"ticket_id": ticket.id, "new_ticket": is_new_ticket}
