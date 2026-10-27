"""The HTTP API: guest messages from the app, and maintenance reports from the front desk."""

from fastapi import FastAPI
from pydantic import BaseModel

from bellhop.front_desk import answer_guest
from bellhop.maintenance import triage_report
from bellhop.rooms import GuestLog, TicketStore

app = FastAPI(title="Bellhop")
guest_log = GuestLog()
tickets = TicketStore()


class GuestMessage(BaseModel):
    room: str
    message: str


class MaintenanceReport(BaseModel):
    room: str
    report: str


@app.post("/guest-messages")
async def post_guest_message(body: GuestMessage) -> dict:
    guest_log.create(room=body.room, direction="in", text=body.message)
    reply = await answer_guest(body.room, body.message)
    guest_log.create(room=body.room, direction="out", text=reply)
    return {"reply": reply}


@app.post("/maintenance")
async def post_maintenance(body: MaintenanceReport) -> dict:
    work_order = await triage_report(body.room, body.report)
    urgency, _, summary = work_order.partition("\n")
    ticket_id = tickets.create(room=body.room, urgency=urgency.strip().lower(), summary=summary.strip())
    return {"ticket": ticket_id, "urgency": urgency.strip().lower()}
