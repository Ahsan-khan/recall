"""Support service API, called by the agent sidebar."""

from fastapi import FastAPI
from openai import OpenAI
from pydantic import BaseModel

from .macros import rewrite_macro
from .summarizer import Summarizer

app = FastAPI(title="Tidewater Support")

summarizer = Summarizer(OpenAI())


class ThreadIn(BaseModel):
    product: str
    thread_text: str


class MacroIn(BaseModel):
    text: str


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.post("/threads/summary")
def thread_summary(payload: ThreadIn):
    return {"summary": summarizer.summarize_thread(payload.thread_text, payload.product)}


@app.post("/macros/rewrite")
def macro_rewrite(payload: MacroIn):
    return {"text": rewrite_macro(payload.text)}
