"""Stand-ins for SDK responses, with only the attributes our code reads."""

from types import SimpleNamespace


def chat_reply(text: str) -> SimpleNamespace:
    """An OpenAI chat completion whose first choice says `text`."""
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


def claude_reply(text: str) -> SimpleNamespace:
    """An Anthropic message with one text block."""
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)])
