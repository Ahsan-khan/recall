from app.schemas import TicketClassification, TicketFields
from app.workflows.triage.routing import route_ticket


def classification(urgency: str, category: str) -> TicketClassification:
    return TicketClassification(urgency=urgency, category=category, confidence=0.9, reason="test")


def test_urgent_payroll_goes_to_specialists_and_pages_oncall():
    decision = route_ticket(classification("urgent", "payroll"), TicketFields())

    assert decision.queue == "payroll-specialists"
    assert decision.priority == 1
    assert decision.page_oncall


def test_urgent_billing_does_not_page_oncall():
    decision = route_ticket(classification("urgent", "billing"), TicketFields())

    assert decision.queue == "billing"
    assert not decision.page_oncall


def test_business_plan_moves_up_one_level():
    decision = route_ticket(classification("normal", "how_to"), TicketFields(plan="Business"))

    assert decision.queue == "general"
    assert decision.priority == 2


def test_cancellation_goes_to_retention_whatever_the_category():
    decision = route_ticket(classification("low", "billing"), TicketFields(wants_cancellation=True))

    assert decision.queue == "retention"
    assert decision.priority == 3
