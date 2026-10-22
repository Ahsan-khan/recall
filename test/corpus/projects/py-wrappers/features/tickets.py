# Project: py-wrappers (features/tickets.py)
# Tests: a level-2 wrapper (summarize_ticket calls summarize) and a second level-1 wrapper
# (tag_ticket calls complete directly with a literal system text).
from features.summaries import summarize
from llm.client import complete


def summarize_ticket(ticket_body):
    return summarize("Ticket body: " + ticket_body)


def tag_ticket(ticket_body):
    return complete("You tag tickets.", "Tags for: " + ticket_body)
