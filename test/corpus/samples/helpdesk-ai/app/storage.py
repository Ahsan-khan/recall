"""Database reads and writes for the API and the workflows. Each function uses its own short session."""

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from statistics import median

from sqlalchemy import func, select

from app.db import session_scope
from app.models import CustomerRow, DraftRow, IncidentRow, MessageRow, SettingRow, TicketRow
from app.schemas import (
    CustomerProfile,
    ReplyContext,
    RouteDecision,
    Ticket,
    TicketClassification,
    TicketFields,
)


def _to_ticket(row: TicketRow, customer: CustomerRow, body: str) -> Ticket:
    return Ticket(
        id=row.id,
        customer_id=customer.id,
        customer_name=customer.name,
        customer_email=customer.email,
        plan=customer.plan,
        subject=row.subject,
        body=body,
        urgency=row.urgency,
        created_at=row.created_at,
    )


# Customers and tickets ---------------------------------------------------------------------------


async def upsert_customer(email: str, name: str) -> CustomerRow:
    """The customer with this email address, created on first contact."""
    async with session_scope() as session:
        customer = await session.scalar(select(CustomerRow).where(CustomerRow.email == email))
        if customer is None:
            customer = CustomerRow(email=email, name=name or email)
            session.add(customer)
            await session.flush()
        return customer


async def create_ticket(customer: CustomerRow, subject: str, body: str) -> Ticket:
    async with session_scope() as session:
        row = TicketRow(customer_id=customer.id, subject=subject)
        session.add(row)
        await session.flush()
        await session.refresh(row)
        return _to_ticket(row, customer, body)


async def get_ticket(ticket_id: int) -> Ticket | None:
    """A ticket, with the customer's first message as its body."""
    async with session_scope() as session:
        row = await session.get(TicketRow, ticket_id)
        if row is None:
            return None
        customer = await session.get(CustomerRow, row.customer_id)
        first_message = await session.scalar(
            select(MessageRow.body)
            .where(MessageRow.ticket_id == ticket_id, MessageRow.author == "customer")
            .order_by(MessageRow.created_at)
            .limit(1)
        )
        return _to_ticket(row, customer, first_message or "")


async def find_ticket_by_email_id(email_message_id: str) -> Ticket | None:
    """The ticket an email replies to, found through the Message-Id its In-Reply-To header names."""
    async with session_scope() as session:
        ticket_id = await session.scalar(
            select(MessageRow.ticket_id).where(MessageRow.email_message_id == email_message_id)
        )
    return await get_ticket(ticket_id) if ticket_id else None


async def add_message(ticket_id: int, author: str, body: str, email_message_id: str | None = None) -> int:
    """Store a message on a ticket and return its id. author is "customer", "agent" or "note"."""
    async with session_scope() as session:
        row = MessageRow(ticket_id=ticket_id, author=author, body=body, email_message_id=email_message_id)
        session.add(row)
        await session.flush()
        return row.id


async def set_message_sentiment(message_id: int, label: str) -> None:
    async with session_scope() as session:
        row = await session.get(MessageRow, message_id)
        if row is not None:
            row.sentiment = label


async def save_triage(
    ticket_id: int,
    classification: TicketClassification,
    fields: TicketFields,
    decision: RouteDecision,
) -> None:
    async with session_scope() as session:
        row = await session.get(TicketRow, ticket_id)
        row.urgency = classification.urgency
        row.category = classification.category
        row.fields = fields.model_dump(mode="json")
        row.queue = decision.queue
        row.priority = decision.priority
        row.status = "open"


async def mark_escalated(ticket_id: int) -> None:
    async with session_scope() as session:
        row = await session.get(TicketRow, ticket_id)
        row.escalated = True


async def get_customer_profile(customer_id: int) -> CustomerProfile:
    async with session_scope() as session:
        row = await session.get(CustomerRow, customer_id)
        return CustomerProfile(
            id=row.id, name=row.name, company=row.company, plan=row.plan, since=row.customer_since
        )


async def recent_tickets(customer_id: int, exclude: int, limit: int = 5) -> list[TicketRow]:
    """The customer's latest tickets, newest first, without the one being answered."""
    async with session_scope() as session:
        rows = await session.scalars(
            select(TicketRow)
            .where(TicketRow.customer_id == customer_id, TicketRow.id != exclude)
            .order_by(TicketRow.created_at.desc())
            .limit(limit)
        )
        return list(rows)


async def ticket_timeline(ticket_id: int) -> str:
    """Every message and note on a ticket as dated lines, oldest first (for the escalation brief)."""
    async with session_scope() as session:
        rows = await session.scalars(
            select(MessageRow).where(MessageRow.ticket_id == ticket_id).order_by(MessageRow.created_at)
        )
        return "\n".join(f"{m.created_at:%b %d %H:%M} [{m.author}] {m.body[:600]}" for m in rows)


# Drafts and settings -----------------------------------------------------------------------------


async def save_draft(ctx: ReplyContext) -> None:
    problems = [p.model_dump() for p in ctx.review.problems] if ctx.review else None
    async with session_scope() as session:
        session.add(
            DraftRow(
                ticket_id=ctx.ticket.id,
                agent_name=ctx.agent_name,
                body=ctx.final_text,
                status=ctx.status,
                problems=problems,
            )
        )


async def latest_draft(ticket_id: int) -> DraftRow | None:
    async with session_scope() as session:
        return await session.scalar(
            select(DraftRow)
            .where(DraftRow.ticket_id == ticket_id)
            .order_by(DraftRow.created_at.desc())
            .limit(1)
        )


async def get_setting(key: str, default: str = "") -> str:
    """An admin setting from the agent console's Settings page, or `default` when nobody set it."""
    async with session_scope() as session:
        value = await session.scalar(select(SettingRow.value).where(SettingRow.key == key))
    return value if value else default


# Incidents ---------------------------------------------------------------------------------------


class IncidentBoard:
    """Open incidents from the status page, kept in memory. The scheduler refreshes it every minute."""

    def __init__(self) -> None:
        self._open: list[IncidentRow] = []

    async def refresh(self) -> None:
        async with session_scope() as session:
            rows = await session.scalars(
                select(IncidentRow).where(IncidentRow.resolved_at.is_(None)).order_by(IncidentRow.started_at)
            )
            self._open = list(rows)

    def summary(self) -> str:
        """One line per open incident, for prompts. "None." when everything is running."""
        if not self._open:
            return "None."
        return "\n".join(f"- {i.code}: {i.title} (since {i.started_at:%H:%M} UTC)" for i in self._open)


incident_board = IncidentBoard()


# Weekly numbers ----------------------------------------------------------------------------------


@dataclass
class WeeklyStats:
    created: int
    solved: int
    median_first_reply_hours: float | None
    average_created_last_4_weeks: float
    by_category: dict[str, int]
    example_subjects: dict[str, str]
    open_escalations: list[str] = field(default_factory=list)

    def numbers_table(self) -> str:
        hours = self.median_first_reply_hours
        first_reply = f"{hours:.1f} h" if hours is not None else "n/a"
        return (
            f"- New tickets: {self.created} (4-week average: {self.average_created_last_4_weeks:.0f})\n"
            f"- Solved: {self.solved}\n"
            f"- Median time to first reply: {first_reply}"
        )

    def themes_table(self) -> str:
        top = sorted(self.by_category.items(), key=lambda item: item[1], reverse=True)[:5]
        return "\n".join(f"- {cat}: {n} (for example: {self.example_subjects[cat]})" for cat, n in top)

    def escalation_lines(self) -> str:
        return "\n".join(f"- {line}" for line in self.open_escalations) or "- None"


def _day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=timezone.utc)


async def weekly_stats(start: date, end: date) -> WeeklyStats:
    """Ticket numbers for the days start to end, inclusive."""
    since, until = _day_start(start), _day_start(end + timedelta(days=1))
    async with session_scope() as session:
        tickets = list(
            await session.scalars(
                select(TicketRow).where(TicketRow.created_at >= since, TicketRow.created_at < until)
            )
        )
        created_4_weeks = await session.scalar(
            select(func.count(TicketRow.id)).where(
                TicketRow.created_at >= since - timedelta(weeks=4), TicketRow.created_at < since
            )
        )
        open_escalations = list(
            await session.scalars(
                select(TicketRow).where(TicketRow.escalated.is_(True), TicketRow.solved_at.is_(None))
            )
        )

    by_category: dict[str, int] = {}
    example_subjects: dict[str, str] = {}
    for ticket in tickets:
        category = ticket.category or "untriaged"
        by_category[category] = by_category.get(category, 0) + 1
        example_subjects.setdefault(category, ticket.subject)

    reply_hours = [
        (t.first_reply_at - t.created_at).total_seconds() / 3600
        for t in tickets
        if t.first_reply_at is not None
    ]
    return WeeklyStats(
        created=len(tickets),
        solved=sum(1 for t in tickets if t.solved_at is not None),
        median_first_reply_hours=median(reply_hours) if reply_hours else None,
        average_created_last_4_weeks=(created_4_weeks or 0) / 4,
        by_category=by_category,
        example_subjects=example_subjects,
        open_escalations=[f"#{t.id} {t.subject} ({t.queue or 'no queue'})" for t in open_escalations],
    )
