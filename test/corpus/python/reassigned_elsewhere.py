# Case: reassigned_elsewhere
# Tests: a module constant that another function reassigns through "global", and a dict member that
# is reassigned at module level after the dict literal.
# Expected: SPEC 5: a name or member assigned in more than one place is dynamic ("assigned in more
# than one place"), even when the other assignment is inside another function, so the scanner never
# shows a text the program may have replaced. The expr is the name or member as written. The
# literal pieces stay text and "question" is a placeholder: partial.
from anthropic import Anthropic

client = Anthropic()

PERSONA = "You are a cheerful assistant."

PROMPTS = {"closing": "End with a smile."}
PROMPTS["closing"] = "End politely."


def set_persona(text):
    global PERSONA
    PERSONA = text


def chat_with_persona(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=PERSONA,
        messages=[{"role": "user", "content": "Question: " + question + " " + PROMPTS["closing"]}],
    )
