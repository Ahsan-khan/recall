"""LM Studio's local server speaks the OpenAI API, so the OpenAI SDK works with a base_url."""
from openai import OpenAI

from relay.config import settings
from relay.prompts import EXTRACT_SYSTEM

local = OpenAI(base_url="http://localhost:1234/v1", api_key="lm-studio")


def extract_contacts(text: str) -> str:
    """Runs fully on this machine, for text that must not leave it."""
    completion = local.chat.completions.create(
        model=settings.local_model,
        temperature=0,
        messages=[
            {"role": "system", "content": EXTRACT_SYSTEM},
            {"role": "user", "content": f"Text:\n{text}"},
        ],
    )
    return completion.choices[0].message.content or "{}"
