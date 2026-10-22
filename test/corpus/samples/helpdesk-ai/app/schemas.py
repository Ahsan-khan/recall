"""What the workflows pass around, and the structured answers we ask the models for."""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

Urgency = Literal["urgent", "high", "normal", "low"]
Category = Literal[
    "billing",
    "payroll",
    "invoicing",
    "bank_connection",
    "account_access",
    "bug",
    "how_to",
    "feature_request",
    "cancellation",
    "other",
]


class Ticket(BaseModel):
    """A ticket as the workflows see it: the customer's first message plus who sent it."""

    id: int
    customer_id: int
    customer_name: str
    customer_email: str
    plan: str
    subject: str
    body: str
    urgency: Urgency | None = None
    created_at: datetime


class CustomerProfile(BaseModel):
    id: int
    name: str
    company: str
    plan: str
    since: date

    @property
    def first_name(self) -> str:
        parts = self.name.split()
        return parts[0] if parts else "there"


# Triage ------------------------------------------------------------------------------------------


class TicketClassification(BaseModel):
    """The JSON object the triage prompt asks for."""

    urgency: Urgency
    category: Category
    confidence: float = Field(ge=0, le=1)
    reason: str


class TicketFields(BaseModel):
    """Structured output of the extraction step (OpenAI Responses API, text_format)."""

    plan: str | None = None
    invoice_ids: list[str] = Field(default_factory=list)
    pay_run_date: date | None = None
    employees_affected: int | None = None
    bank_name: str | None = None
    error_message: str | None = None
    wants_cancellation: bool = False


class RouteDecision(BaseModel):
    queue: str
    priority: int  # 1 is the most urgent
    page_oncall: bool = False


class TriageResult(BaseModel):
    ticket_id: int
    classification: TicketClassification
    fields: TicketFields
    decision: RouteDecision


# Reply drafting ----------------------------------------------------------------------------------


class ReviewProblem(BaseModel):
    quote: str
    rule: str
    fix: str


class DraftReview(BaseModel):
    """The JSON object the review prompt asks for."""

    verdict: Literal["pass", "fix", "block"]
    problems: list[ReviewProblem] = Field(default_factory=list)


@dataclass
class ReplyContext:
    """Everything the reply flow knows about one ticket. Each step reads it and fills in its part."""

    ticket: Ticket
    agent_name: str
    customer: CustomerProfile | None = None
    history: str = ""
    draft: str = ""
    review: DraftReview | None = None
    final_text: str = ""
    status: str = "drafting"
