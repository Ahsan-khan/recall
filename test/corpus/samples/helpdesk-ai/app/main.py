"""The FastAPI app: routes, startup work and the scheduled jobs.

Run locally with: uvicorn app.main:app --reload
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from fastapi import FastAPI

from app.api import inbound, tickets
from app.db import create_tables
from app.features.digest import send_weekly_digest
from app.storage import incident_board

scheduler = AsyncIOScheduler(timezone="UTC")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    await create_tables()
    await incident_board.refresh()
    scheduler.add_job(incident_board.refresh, "interval", minutes=1, id="incident-board")
    scheduler.add_job(send_weekly_digest, CronTrigger(day_of_week="mon", hour=8), id="weekly-digest")
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title="helpdesk-ai", version="0.9.0", lifespan=lifespan)
app.include_router(inbound.router)
app.include_router(tickets.router)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}
