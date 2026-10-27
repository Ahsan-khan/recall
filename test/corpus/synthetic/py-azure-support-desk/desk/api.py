"""The webhook the help desk calls for every new ticket."""
import json
import urllib.request

from fastapi import FastAPI

from desk.llm import classify_ticket, draft_reply, write_handoff_note
from desk.models import TicketIn
from desk.settings import settings
from desk.store import tickets

app = FastAPI(title="Northwind desk webhook")


def notify_engineers(ticket_id: int, note: str) -> None:
    if not settings.engineers_webhook:
        return
    data = json.dumps({"text": f"Urgent ticket {ticket_id}:\n{note}"}).encode()
    urllib.request.urlopen(urllib.request.Request(settings.engineers_webhook, data=data), timeout=10)


@app.post("/webhooks/tickets")
def receive_ticket(ticket: TicketIn) -> dict:
    category = classify_ticket(ticket.subject, ticket.body)
    ticket_id = tickets.create(ticket, category)
    draft = draft_reply(ticket)
    note = None
    if ticket.priority == "urgent":
        note = write_handoff_note(ticket)
        notify_engineers(ticket_id, note)
    tickets.save_draft(ticket_id, draft, note)
    return {"id": ticket_id, "category": category}
