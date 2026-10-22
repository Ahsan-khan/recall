"""Triage step 3: pick a queue and a priority.

Plain rules on purpose: routing has to be predictable, and the team lead can read this file.
"""

from app.schemas import RouteDecision, TicketClassification, TicketFields

QUEUES = {
    "payroll": "payroll-specialists",
    "bank_connection": "payments",
    "billing": "billing",
    "cancellation": "retention",
    "account_access": "account-security",
    "bug": "product-support",
}
PRIORITY = {"urgent": 1, "high": 2, "normal": 3, "low": 4}

# Urgent tickets in these categories page the on-call engineer: money or data is at stake.
PAGE_ONCALL_CATEGORIES = {"payroll", "bank_connection", "bug"}


def route_ticket(classification: TicketClassification, fields: TicketFields) -> RouteDecision:
    """Queue by category, priority by urgency. Business customers and cancellations move up one level."""
    queue = QUEUES.get(classification.category, "general")
    priority = PRIORITY[classification.urgency]
    if fields.plan == "Business" or fields.wants_cancellation:
        priority = max(1, priority - 1)
    if fields.wants_cancellation:
        queue = "retention"
    page_oncall = classification.urgency == "urgent" and classification.category in PAGE_ONCALL_CATEGORIES
    return RouteDecision(queue=queue, priority=priority, page_oncall=page_oncall)
