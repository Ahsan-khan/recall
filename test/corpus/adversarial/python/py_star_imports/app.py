# Project: py_star_imports (app.py)
# Tests: from x import * with __all__ (built with +=) and without it, next to module names of the
# same spelling that are bound before the star imports.
# Expected: "from texts import *" binds only SIGNOFF and RULES (its __all__), so GREETING stays
# "Hello from app.". "from notes_mod import *" binds the names without a leading underscore, so
# PUBLIC_TIP comes from notes_mod and _NOTE stays "Note from app.".
from anthropic import Anthropic

GREETING = "Hello from app."
_NOTE = "Note from app."

from texts import *  # noqa: E402,F403
from notes_mod import *  # noqa: E402,F403

client = Anthropic()


def adv_star_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        system=RULES + " " + PUBLIC_TIP,
        messages=[{"role": "user", "content": GREETING + " " + question + " " + SIGNOFF + " " + _NOTE}],
    )
