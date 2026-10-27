"""Tag suggestions. Still on the older google-generativeai SDK; moving it to google-genai is on the list."""

import json
import os

import google.generativeai as legacy_genai

from inkwell.prompts import TAG_SYSTEM

legacy_genai.configure(api_key=os.environ["GEMINI_API_KEY"])

tagger = legacy_genai.GenerativeModel(
    model_name="gemini-1.5-flash",
    system_instruction=TAG_SYSTEM,
    generation_config={"response_mime_type": "application/json", "temperature": 0.2},
)


def suggest_tags(note_markdown: str) -> list[str]:
    """Up to six tags for one note. An unreadable answer means no suggestions."""
    response = tagger.generate_content(f"Suggest tags for this note.\n\n{note_markdown}")
    try:
        tags = json.loads(response.text)
    except json.JSONDecodeError:
        return []
    return [tag for tag in tags if isinstance(tag, str)][:6]


def check_tagger() -> bool:
    """Used by /health: a tiny request that proves the key and the model both work."""
    response = tagger.generate_content("Reply with the JSON array [\"ok\"] and nothing else.")
    return response.text.strip() == '["ok"]'
