"""The text tools: each one picks a backend and builds its prompt."""
from relay.backends.groq_backend import GroqUnavailable, groq_complete
from relay.backends.ollama import ollama_chat
from relay.backends.openrouter import openrouter_complete
from relay.config import settings
from relay.prompts import CLASSIFY_SYSTEM, REWRITE_SYSTEM, SUMMARY_SYSTEM


async def summarize(text: str) -> str:
    user = f"Summarise the text below.\n\n<text>\n{text}\n</text>"
    try:
        return groq_complete(SUMMARY_SYSTEM, user)
    except GroqUnavailable:
        return await openrouter_complete(SUMMARY_SYSTEM, user, model=settings.fallback_model)


async def rewrite(text: str, tone: str) -> str:
    return await openrouter_complete(
        REWRITE_SYSTEM,
        "Tone: " + tone + "\n\nMessage to rewrite:\n" + text,
        model=settings.rewrite_model,
    )


async def classify(text: str) -> str:
    label = await ollama_chat(CLASSIFY_SYSTEM, f"Message:\n{text}\n\nLabel:")
    return label.split()[0] if label else "other"
