"""FastAPI entry point: uvicorn app.main:app --reload"""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import settings
from app.db import init_db
from app.routes import router
from app.seed import seed_starter_quizzes


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    if settings.seed_quizzes:
        seed_starter_quizzes()
    yield


app = FastAPI(title="Pip Tutor", version="0.4.0", lifespan=lifespan)
app.include_router(router)


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True}
