"""Azure OpenAI calls for the desk. Deployment names come from Settings."""
import os

from openai import AzureOpenAI as Azure

from desk.models import TicketIn
from desk.prompts import CLASSIFY_SYSTEM, ESCALATION_SYSTEM, HANDOFF_SYSTEM, STANDARD_SYSTEM
from desk.settings import settings

client = Azure(
    azure_endpoint=settings.endpoint,
    api_key=os.environ.get("AZURE_OPENAI_API_KEY"),
    api_version=settings.api_version,
)

CATEGORIES = {"delivery", "repair", "warranty", "billing", "account", "other"}


def classify_ticket(subject: str, body: str) -> str:
    completion = client.chat.completions.create(
        model=settings.classifier_deployment,
        temperature=0,
        max_tokens=5,
        messages=[
            {"role": "system", "content": CLASSIFY_SYSTEM},
            {"role": "user", "content": "\n".join([f"Subject: {subject}", "", body, "", "Category:"])},
        ],
    )
    label = (completion.choices[0].message.content or "").strip().lower()
    return label if label in CATEGORIES else "other"


def draft_reply(ticket: TicketIn) -> str:
    if ticket.priority == "urgent":
        system = ESCALATION_SYSTEM
    else:
        system = STANDARD_SYSTEM
    completion = client.chat.completions.create(
        model=settings.deployment,
        temperature=0.4,
        messages=[
            {"role": "system", "content": system},
            {
                "role": "user",
                "content": f"Customer: {ticket.customer_name}\nAppliance: {ticket.appliance}\nSubject: {ticket.subject}\n\n{ticket.body}",
            },
        ],
    )
    return completion.choices[0].message.content or ""


def write_handoff_note(ticket: TicketIn) -> str:
    completion = client.chat.completions.create(
        model=settings.deployment,
        temperature=0.2,
        messages=[
            {"role": "system", "content": HANDOFF_SYSTEM},
            {
                "role": "user",
                "content": "Ticket " + ticket.external_id + " from " + ticket.customer_name + "\n"
                + "Appliance: " + ticket.appliance + "\n\n"
                + ticket.body,
            },
        ],
    )
    return completion.choices[0].message.content or ""
