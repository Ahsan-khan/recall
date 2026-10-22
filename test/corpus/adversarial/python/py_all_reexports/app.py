# Project: py_all_reexports (app.py)
# Tests: names re-exported by a package __init__ through star imports limited by __all__.
# Expected: kit binds SYSTEM twice (base, then overrides), so SPEC 5 makes it dynamic; "Base
# system." would be wrong. overrides' __all__ leaves FOOTER out, so FOOTER is "Base footer." and
# never "Override footer (not exported).". TITLE is HEADER from kit/base.py.
from anthropic import Anthropic

from kit import FOOTER, SYSTEM, TITLE

client = Anthropic()


def adv_kit_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        system=SYSTEM,
        messages=[{"role": "user", "content": TITLE + " " + question + " " + FOOTER}],
    )
