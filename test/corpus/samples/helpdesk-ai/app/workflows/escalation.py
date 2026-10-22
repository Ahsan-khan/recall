"""Escalation: brief the on-call engineer in Slack and suggest a holding reply for the customer.

Runs when triage pages on-call (app/workflows/triage/pipeline.py) or when an agent clicks Escalate.
Built with LangChain so these chains share tracing with our other LangChain tooling.
"""

import textwrap
from dataclasses import dataclass

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

from app.config import settings
from app.notify import post_to_slack
from app.prompts import BRAND_VOICE, SAFETY_RULES
from app.storage import add_message, get_ticket, mark_escalated, ticket_timeline

ONCALL_SYSTEM = textwrap.dedent("""\
    You write escalation briefs for Tallyfern's on-call engineers. The engineer reading your brief
    has just been paged and has not seen the ticket.

    Use exactly these five parts, in this order:
    *What is happening*: one or two sentences, in the customer's terms.
    *Who is affected*: the customer, their plan, and how many employees or invoices are affected.
    *What we know*: facts from the timeline, newest first. Label guesses as guesses.
    *What support tried*: each step and what happened.
    *Ask*: the one decision or action support needs from engineering.

    Rules:
    - Under 200 words. Slack formatting: *bold* and "- " bullets, no headings.
    - Leave out bank details, tax IDs and passwords, even when they appear in the timeline.
    - When the timeline doesn't answer a part, write "Unknown" instead of guessing.
    """)

ONCALL_REQUEST = (
    "Ticket #{ticket_id} ({plan} plan, urgency: {urgency})\n"
    "Customer: {customer_name}\n"
    "Why it was escalated: {reason}\n\n"
    "Timeline, oldest first:\n"
    "{timeline}"
)

HOLDING_INSTRUCTIONS = textwrap.dedent("""\
    You write a short holding reply to a customer whose problem has just been escalated to
    Tallyfern's engineers. It shows them a person is on it, without promising what we can't promise.

    - Say that our engineering team has the problem and someone is actively working on it.
    - Say when they will hear from us next: within 4 business hours for urgent tickets, otherwise
      by the end of the next business day.
    - Don't guess the cause and don't promise a fix time.
    - 40 to 90 words, plain text, no signature.
    """)

ONCALL_BRIEF_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", ONCALL_SYSTEM),
        ("human", ONCALL_REQUEST),
    ]
)

HOLDING_REPLY_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", HOLDING_INSTRUCTIONS + "\n" + BRAND_VOICE + "\n" + SAFETY_RULES),
        (
            "human",
            "Customer's first name: {first_name}\n"
            "Urgency: {urgency}\n\n"
            "Their message:\n{customer_message}",
        ),
    ]
)

_llm = ChatOpenAI(model=settings.escalation_model)
oncall_brief_chain = ONCALL_BRIEF_PROMPT | _llm | StrOutputParser()
holding_reply_chain = HOLDING_REPLY_PROMPT | _llm | StrOutputParser()


@dataclass
class Escalation:
    ticket_id: int
    brief: str
    holding_reply: str


async def escalate_ticket(ticket_id: int, reason: str) -> Escalation:
    """Page on-call with a brief, and leave a suggested holding reply on the ticket as an internal note."""
    ticket = await get_ticket(ticket_id)
    if ticket is None:
        raise LookupError(f"Ticket {ticket_id} not found")
    timeline = await ticket_timeline(ticket.id)
    urgency = ticket.urgency or "not triaged"

    brief = await oncall_brief_chain.ainvoke(
        {
            "ticket_id": ticket.id,
            "plan": ticket.plan,
            "urgency": urgency,
            "customer_name": ticket.customer_name,
            "reason": reason,
            "timeline": timeline,
        }
    )
    holding_reply = await holding_reply_chain.ainvoke(
        {
            "first_name": (ticket.customer_name.split() or ["there"])[0],
            "urgency": urgency,
            "customer_message": ticket.body,
        }
    )

    await post_to_slack(settings.oncall_webhook_url, f"*Escalated: ticket #{ticket.id}*\n{brief}")
    await add_message(ticket.id, author="note", body=f"Suggested holding reply:\n\n{holding_reply}")
    await mark_escalated(ticket.id)
    return Escalation(ticket_id=ticket.id, brief=brief, holding_reply=holding_reply)
