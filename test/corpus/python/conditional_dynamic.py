# Case: conditional_dynamic
# Tests: a name assigned in both branches of an if, a module-level name assigned twice, and a
# conditional expression used directly as a message content.
# Expected: SPEC 5 says anything conditional or reassigned is dynamic, never guessed. The
# dynamic expr is the source text where reading stopped: the name for the two names, the whole
# conditional expression for the assistant content. The literal pieces around them stay text,
# so the status is partial.
from anthropic import Anthropic

client = Anthropic()

STYLE = "formal"
STYLE = "casual"


def concierge_answer(question, premium):
    if premium:
        system = "You are a premium concierge."
    else:
        system = "You are a helpful assistant."
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=500,
        system=system,
        messages=[
            {"role": "user", "content": "Style: " + STYLE + ". " + question},
            {"role": "assistant", "content": "Sure." if premium else "OK."},
        ],
    )
