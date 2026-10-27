"""Rewrites saved replies (macros) in the house voice."""

from openai import OpenAI
from shared_prompts import BRAND_VOICE
from shared_prompts.support import MACRO_REWRITE_INSTRUCTIONS

client = OpenAI()


def rewrite_macro(macro_text: str) -> str:
    response = client.responses.create(
        model="gpt-4.1",
        instructions=MACRO_REWRITE_INSTRUCTIONS + "\n\n" + BRAND_VOICE,
        input=f"Rewrite this saved reply:\n\n{macro_text}",
    )
    return response.output_text
