# Case: wrapper_defaults
# Tests: a wrapper whose parameters have default values, called with an argument left out, with a
# keyword argument, and positionally; the prompt parameter flows through a local variable.
# Expected: SPEC 5 (wrappers): every call is visible and readable, so each becomes its own call
# site and the wrapper's own call site is dropped. An argument left out takes the parameter's
# default (DEFAULT_SYSTEM or "neutral"), which is what Python passes at runtime.
from anthropic import Anthropic

client = Anthropic()

DEFAULT_SYSTEM = "You are a helpful assistant."


def ask_with_defaults(prompt, system=DEFAULT_SYSTEM, tone="neutral"):
    content = "Question: " + prompt
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=system + " Tone: " + tone + ".",
        messages=[{"role": "user", "content": content}],
    )


first = ask_with_defaults("Name a planet.")
second = ask_with_defaults(prompt="Name a moon.", tone="playful")
third = ask_with_defaults("Name a star.", "You are an astronomer.")
