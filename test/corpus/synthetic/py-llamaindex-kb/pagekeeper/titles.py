"""Suggests titles and tags for new handbook pages.

The handbook editor (a separate app) imports these functions; nothing in this repo calls them.
"""

from llama_index.core.llms import ChatMessage
from llama_index.llms.openai import OpenAI

from pagekeeper.config import HELPER_MODEL
from pagekeeper.prompts import TAGGER_SYSTEM

llm = OpenAI(model=HELPER_MODEL, temperature=0.2)

ALLOWED_TAGS = {"leave", "expenses", "equipment", "security", "benefits", "onboarding", "travel"}


def suggest_title(page_text: str) -> str:
    """A title of at most eight words for a new page."""
    completion = llm.complete(
        "Suggest a title of at most eight words for this handbook page. "
        "Use sentence case and no full stop at the end.\n\n" + page_text
    )
    return completion.text.strip()


def suggest_tags(title: str, page_text: str) -> list[str]:
    """Two to four tags from the allowed list."""
    response = llm.chat(
        [
            ChatMessage(role="system", content=TAGGER_SYSTEM),
            ChatMessage(role="user", content=f"Page title: {title}\n\n{page_text}\n\nList the tags now."),
        ]
    )
    tags = [t.strip().lower() for t in str(response.message.content).split(",")]
    return [t for t in tags if t in ALLOWED_TAGS][:4]
