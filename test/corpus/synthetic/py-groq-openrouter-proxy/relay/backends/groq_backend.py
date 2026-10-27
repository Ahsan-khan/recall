"""Groq: the fast, cheap default."""
import os

from groq import APIStatusError, Groq
from pydantic import BaseModel

from relay.config import settings

client = Groq(api_key=os.environ.get("GROQ_API_KEY"), max_retries=1)


class GroqUnavailable(RuntimeError):
    """Groq is rate limiting us or down; the caller may fall back."""


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    model: str | None = None
    messages: list[ChatMessage]
    temperature: float = 0.7


def groq_complete(system: str, user: str) -> str:
    try:
        completion = client.chat.completions.create(
            model=settings.groq_model,
            temperature=0.2,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        )
    except APIStatusError as err:
        if err.status_code in (429, 503):
            raise GroqUnavailable(str(err)) from err
        raise
    return completion.choices[0].message.content or ""


def forward_chat(request: ChatRequest) -> dict:
    """The pass-through endpoint: the caller's messages go to Groq unchanged."""
    completion = client.chat.completions.create(
        model=request.model or settings.groq_model,
        temperature=request.temperature,
        messages=[{"role": m.role, "content": m.content} for m in request.messages],
    )
    return completion.model_dump()
