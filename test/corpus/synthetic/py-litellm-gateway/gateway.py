"""Model calls for the support tools. Everything goes through LiteLLM so each route can switch provider."""

import json
import os

import litellm

import usage
from config import settings

litellm.drop_params = True

TRIAGE_SYSTEM = open(os.path.join(os.path.dirname(__file__), "prompts", "triage.md"), encoding="utf-8").read()


def _load_prompt(name: str) -> str:
    return open(os.path.join(os.path.dirname(__file__), "prompts", name), encoding="utf-8").read()


REPLY_SYSTEM = _load_prompt("reply.md")

QUEUE_UPDATE_SYSTEM = (
    "You write the morning update on the support queue for team leads. "
    "Use three sentences at most, and lead with the number that changed most since yesterday. "
    "Do not use bullet points or headings."
)


def _record(route: str, response) -> None:
    usage.ledger.create(route, response.model, litellm.completion_cost(completion_response=response))


def triage_ticket(subject: str, body: str) -> dict:
    response = litellm.completion(
        model=settings.triage_model,
        messages=[
            {"role": "system", "content": TRIAGE_SYSTEM},
            {"role": "user", "content": f"Subject: {subject}\n\n{body}"},
        ],
        response_format={"type": "json_object"},
        temperature=0,
        fallbacks=list(settings.triage_fallbacks),
    )
    _record("triage", response)
    return json.loads(response.choices[0].message.content)


async def draft_reply(ticket_body: str, customer_name: str) -> str:
    response = await litellm.acompletion(
        model=settings.reply_model,
        messages=[
            {"role": "system", "content": REPLY_SYSTEM},
            {"role": "user", "content": f"Customer: {customer_name}\n\nTicket:\n{ticket_body}\n\nDraft the reply."},
        ],
        temperature=0.4,
    )
    _record("reply", response)
    return response.choices[0].message.content


async def morning_queue_update() -> str:
    counts = usage.open_ticket_counts()
    response = await litellm.acompletion(
        model=settings.summary_model,
        messages=[
            {"role": "system", "content": QUEUE_UPDATE_SYSTEM},
            {
                "role": "user",
                "content": f"Tickets triaged today, by category: {counts['today']}\nYesterday: {counts['yesterday']}",
            },
        ],
    )
    _record("queue_update", response)
    return response.choices[0].message.content
