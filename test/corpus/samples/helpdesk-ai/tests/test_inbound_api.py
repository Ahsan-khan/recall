from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.main import app

EMAIL = {
    "from": "Dana Whitfield <dana@brightside-bakery.example>",
    "subject": "Payroll stuck in Processing",
    "text": "None of our 12 employees got paid this morning.\n\n-- \nDana Whitfield\nBrightside Bakery",
    "Message-Id": "<a1b2c3@mail.brightside-bakery.example>",
}


@pytest.fixture
def scheduled(monkeypatch: pytest.MonkeyPatch, ticket) -> SimpleNamespace:
    """Stub the database and capture the background tasks instead of running the AI."""
    monkeypatch.setattr("app.api.inbound.upsert_customer", AsyncMock(return_value=SimpleNamespace(id=311)))
    monkeypatch.setattr("app.api.inbound.create_ticket", AsyncMock(return_value=ticket))
    monkeypatch.setattr("app.api.inbound.add_message", AsyncMock(return_value=9001))
    tasks = SimpleNamespace(triage=AsyncMock(), sentiment=AsyncMock())
    monkeypatch.setattr("app.api.inbound.run_triage", tasks.triage)
    monkeypatch.setattr("app.api.inbound.record_sentiment", tasks.sentiment)
    return tasks


def test_a_new_email_creates_a_ticket_and_schedules_triage_and_sentiment(scheduled, ticket):
    response = TestClient(app).post("/webhooks/inbound-email", data=EMAIL)

    assert response.status_code == 202
    assert response.json() == {"ticket_id": ticket.id, "new_ticket": True}
    scheduled.triage.assert_awaited_once_with(ticket)
    scheduled.sentiment.assert_awaited_once_with(9001, "None of our 12 employees got paid this morning.")


def test_a_reply_is_added_to_its_ticket_without_triage(scheduled, ticket, monkeypatch):
    monkeypatch.setattr("app.api.inbound.find_ticket_by_email_id", AsyncMock(return_value=ticket))
    reply = EMAIL | {"In-Reply-To": "<support-4812@tallyfern.example>", "text": "Any update?\n> Hi Dana,"}

    response = TestClient(app).post("/webhooks/inbound-email", data=reply)

    assert response.json() == {"ticket_id": ticket.id, "new_ticket": False}
    scheduled.triage.assert_not_awaited()
    scheduled.sentiment.assert_awaited_once_with(9001, "Any update?")
