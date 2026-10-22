"""Shared fixtures. No test talks to a real model: the API clients are replaced with mocks."""

import os

# The SDK clients are built at import time and want a key; these never leave the test process.
os.environ.setdefault("OPENAI_API_KEY", "test-key-not-real")
os.environ.setdefault("ANTHROPIC_API_KEY", "test-key-not-real")
os.environ.setdefault("HELPDESK_DATABASE_URL", "sqlite+aiosqlite:///:memory:")

from datetime import UTC, date, datetime  # noqa: E402
from unittest.mock import AsyncMock, MagicMock  # noqa: E402

import pytest  # noqa: E402

from app.schemas import CustomerProfile, ReplyContext, Ticket  # noqa: E402


@pytest.fixture
def ticket() -> Ticket:
    return Ticket(
        id=4812,
        customer_id=311,
        customer_name="Dana Whitfield",
        customer_email="dana@brightside-bakery.example",
        plan="Team",
        subject="Payroll stuck in Processing",
        body=(
            "Hi, our payroll was supposed to go out this morning and none of our 12 employees have "
            "been paid. The pay run has said Processing since 6am. People are asking me where their "
            "money is. Please help."
        ),
        created_at=datetime(2026, 10, 19, 9, 41, tzinfo=UTC),
    )


@pytest.fixture
def ctx(ticket: Ticket) -> ReplyContext:
    """A reply context as it looks after drafting, before the review."""
    return ReplyContext(
        ticket=ticket,
        agent_name="Priya",
        customer=CustomerProfile(
            id=311, name="Dana Whitfield", company="Brightside Bakery", plan="Team", since=date(2024, 3, 1)
        ),
        history="- #4721 (2026-09-30, solved): Invoice PDF is missing our logo",
        draft=(
            "Hi Dana,\n\nI'm sorry, I can see your pay run has been stuck in Processing since 6am. "
            "Our payroll team is retrying it now and we'll update you within the hour."
        ),
    )


@pytest.fixture
def fake_openai(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    client = MagicMock()
    client.chat.completions.create = AsyncMock()
    client.responses.parse = AsyncMock()
    monkeypatch.setattr("app.workflows.triage.classify.openai_client", client)
    monkeypatch.setattr("app.workflows.triage.extract.openai_client", client)
    return client


@pytest.fixture
def fake_anthropic(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    client = MagicMock()
    client.messages.create = AsyncMock()
    monkeypatch.setattr("app.workflows.replies.draft.anthropic_client", client)
    monkeypatch.setattr("app.workflows.replies.review.anthropic_client", client)
    return client
