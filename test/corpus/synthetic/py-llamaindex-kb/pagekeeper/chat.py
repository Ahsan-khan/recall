"""Conversations: a chat engine that condenses each follow-up and retrieves handbook sections."""

from llama_index.core.memory import ChatMemoryBuffer

from pagekeeper.index import load_index
from pagekeeper.prompts import CHAT_SYSTEM, CONTEXT_PROMPT

index = load_index()
memory = ChatMemoryBuffer.from_defaults(token_limit=3000)

chat_engine = index.as_chat_engine(
    chat_mode="condense_plus_context",
    memory=memory,
    system_prompt=CHAT_SYSTEM,
    context_prompt=CONTEXT_PROMPT,
    similarity_top_k=3,
)


def chat_turn(message: str) -> str:
    """Sends one staff message and returns Pagekeeper's reply."""
    response = chat_engine.chat(message)
    return str(response)


def reset_chat() -> None:
    chat_engine.reset()
