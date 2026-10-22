# Case: wrapper_defaults_timing (adversarial)
# Tests: when names are read: a parameter default taken from a module constant that a later
# straight-line += extends, a module constant read inside the wrapper body that a later += also
# extends, and a += on the parameter inside the wrapper.
# Expected: Python evaluates a default once, when the def runs, so style is "Be brief." (not
# "Be brief. Be kind."). The body reads GREETING when the wrapper is called, after the +=, so it is
# "Hello. Welcome.". question += ... runs before the call, so the user text ends with
# " Answer in English.".
from anthropic import Anthropic

client = Anthropic()

STYLE = "Be brief."
GREETING = "Hello."


def adv_timed(question, style=STYLE):
    question += " Answer in English."
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=style,
        messages=[{"role": "user", "content": GREETING + " " + question}],
    )


STYLE += " Be kind."
GREETING += " Welcome."

adv_timed("What is new?")
