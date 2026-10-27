"""HTTP API: uvicorn relay.server:app --port 8088"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from pydantic import BaseModel, Field

from relay.backends import openrouter
from relay.backends.groq_backend import ChatRequest, forward_chat
from relay.backends.lmstudio import extract_contacts
from relay.backends.ollama import ollama_chat
from relay.tasks import classify, rewrite, summarize
from relay.usage import usage

logger = logging.getLogger("relay")


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=50_000)


class RewriteIn(TextIn):
    tone: str = Field(default="friendly", max_length=40)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        # Loads the model into memory so the first real request is not slow.
        await ollama_chat("You are a readiness check for a local model server.", "Reply with the single word ready.")
    except Exception:
        logger.warning("Ollama is not answering; /v1/classify will fail until it is up.")
    yield
    await openrouter.close()


app = FastAPI(title="Relay", lifespan=lifespan)


@app.post("/v1/summarize")
async def post_summarize(req: TextIn) -> dict:
    summary = await summarize(req.text)
    usage.create("summarize", "groq", len(req.text))
    return {"summary": summary}


@app.post("/v1/rewrite")
async def post_rewrite(req: RewriteIn) -> dict:
    usage.create("rewrite", "openrouter", len(req.text))
    return {"text": await rewrite(req.text, req.tone)}


@app.post("/v1/classify")
async def post_classify(req: TextIn) -> dict:
    usage.create("classify", "ollama", len(req.text))
    return {"label": await classify(req.text)}


@app.post("/v1/extract")
def post_extract(req: TextIn) -> dict:
    usage.create("extract", "lmstudio", len(req.text))
    return {"result": extract_contacts(req.text)}


@app.post("/v1/chat/completions")
def chat_completions(req: ChatRequest) -> dict:
    usage.create("chat", "groq", sum(len(m.content) for m in req.messages))
    return forward_chat(req)


@app.get("/v1/usage")
def get_usage() -> dict:
    return {endpoint: chars for endpoint, chars in usage.totals()}
