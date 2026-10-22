"""Endpoints the agent console calls: request a draft reply, read it, escalate a ticket.

The console sits behind the company SSO proxy, which sets X-Agent-Name on every request.
"""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from pydantic import BaseModel

from app.schemas import ReplyContext
from app.storage import get_ticket, latest_draft
from app.workflows.escalation import escalate_ticket
from app.workflows.replies.flow import run_reply_flow

router = APIRouter(prefix="/api/tickets", tags=["tickets"])


class EscalateRequest(BaseModel):
    reason: str


class DraftOut(BaseModel):
    status: str
    body: str
    problems: list[dict]


@router.post("/{ticket_id}/draft", status_code=202)
async def request_draft(
    ticket_id: int,
    background_tasks: BackgroundTasks,
    x_agent_name: Annotated[str, Header()],
) -> dict[str, str]:
    """Start the reply flow. The console polls GET .../draft until the draft is there."""
    ticket = await get_ticket(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    background_tasks.add_task(run_reply_flow, ReplyContext(ticket=ticket, agent_name=x_agent_name))
    return {"status": "drafting"}


@router.get("/{ticket_id}/draft")
async def read_draft(ticket_id: int) -> DraftOut:
    draft = await latest_draft(ticket_id)
    if draft is None:
        raise HTTPException(status_code=404, detail="No draft yet")
    return DraftOut(status=draft.status, body=draft.body, problems=draft.problems or [])


@router.post("/{ticket_id}/escalate")
async def escalate(ticket_id: int, payload: EscalateRequest) -> dict[str, str]:
    try:
        escalation = await escalate_ticket(ticket_id, reason=payload.reason)
    except LookupError:
        raise HTTPException(status_code=404, detail="Ticket not found") from None
    return {"brief": escalation.brief, "holding_reply": escalation.holding_reply}
