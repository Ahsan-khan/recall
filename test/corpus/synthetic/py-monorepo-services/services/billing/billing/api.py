"""Billing service API, called by the billing team's console and the scheduler."""

from fastapi import FastAPI
from pydantic import BaseModel

from . import db
from .disputes import draft_dispute_response, draft_dunning_emails
from .notify import text_payment_reminder

app = FastAPI(title="Tidewater Billing")


class DisputeIn(BaseModel):
    invoice_number: str
    customer_message: str


@app.post("/disputes/draft")
def dispute_draft(payload: DisputeIn):
    return {"draft": draft_dispute_response(payload.invoice_number, payload.customer_message)}


@app.post("/dunning/run")
def run_dunning():
    drafts = draft_dunning_emails()
    texted = 0
    for invoice in db.overdue_invoices(min_days=45):
        text_payment_reminder(invoice.customer_phone, invoice.number, f"${invoice.amount_due:,.2f}")
        texted += 1
    return {"drafts": drafts, "texted": texted}
