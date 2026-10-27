"""Dispute replies and dunning emails, drafted by Claude for the billing team to review."""

from anthropic import Anthropic
from shared_prompts import BRAND_VOICE

from . import db
from .prompts import DISPUTE_SYSTEM, DUNNING_SYSTEM

client = Anthropic()


def draft_dispute_response(invoice_number: str, customer_message: str) -> str:
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=900,
        system=DISPUTE_SYSTEM + "\n\n" + BRAND_VOICE,
        messages=[
            {
                "role": "user",
                "content": f"Invoice {invoice_number}\n\nThe customer wrote:\n{customer_message}\n\nDraft the reply.",
            }
        ],
    )
    return response.content[0].text


def draft_dunning_emails() -> list[dict]:
    """One draft per invoice that is 30 or more days overdue. Run on the 1st and 15th of each month."""
    drafts = []
    for invoice in db.overdue_invoices(min_days=30):
        response = client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=500,
            system=DUNNING_SYSTEM + "\n\n" + BRAND_VOICE,
            messages=[
                {
                    "role": "user",
                    "content": (
                        f"Customer: {invoice.customer_name}\n"
                        f"Invoice: {invoice.number}, due {invoice.due_date:%B %d, %Y}\n"
                        f"Amount due: {invoice.amount_due}\n"
                        f"Days overdue: {invoice.days_overdue}"
                    ),
                }
            ],
        )
        drafts.append({"invoice": invoice.number, "email": response.content[0].text})
    return drafts
