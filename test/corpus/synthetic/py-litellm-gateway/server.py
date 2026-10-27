"""The gateway's HTTP API, used by the help desk and the agent sidebar."""

from fastapi import FastAPI
from pydantic import BaseModel

import gateway
import local_models
import usage

app = FastAPI(title="Switchyard")


class TicketIn(BaseModel):
    subject: str
    body: str


class ReplyIn(BaseModel):
    customer_name: str
    body: str


class RedactIn(BaseModel):
    text: str


@app.on_event("startup")
def startup() -> None:
    local_models.warm_up()


@app.post("/triage")
def triage(ticket: TicketIn):
    result = gateway.triage_ticket(ticket.subject, ticket.body)
    usage.save_triage(result)
    return result


@app.post("/reply")
async def reply(req: ReplyIn):
    return {"draft": await gateway.draft_reply(req.body, req.customer_name)}


@app.post("/redact")
def redact(req: RedactIn):
    return {"text": local_models.redact_pii(req.text)}


@app.post("/queue/update")
async def queue_update():
    return {"text": await gateway.morning_queue_update()}


@app.get("/usage")
def usage_report(days: int = 7):
    return usage.ledger.totals(days=days)
