"""Quiz mode: Gemini asks questions about yesterday's notes."""

from google.genai import types

from inkwell import db
from inkwell.config import settings
from inkwell.gemini import client
from inkwell.prompts import QUIZ_SYSTEM


def start_daily_quiz():
    """Open a quiz chat about yesterday's pages. Returns the chat and its first question."""
    notes = db.export_markdown(days=1)
    chat = client.chats.create(
        model=settings.text_model,
        config=types.GenerateContentConfig(system_instruction=QUIZ_SYSTEM, temperature=0.7),
    )
    chat.send_message(f"These are my notes from yesterday:\n\n{notes}\n\nRead them, then reply only with \"Ready\".")
    first = chat.send_message("Ask me the first question now. Just the question: no hints and no answer.")
    return chat, first.text
