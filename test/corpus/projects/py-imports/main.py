# Project: py-imports (main.py)
# Tests: absolute imports from project modules: "import prompts" + attribute access,
# "from prompts import X as Y" (alias), and a name re-exported by a package __init__.py.
# Expected: every name resolves to its defining literal in another file (SPEC 5, imports), so the
# system part and the user prefix are plain text; "name" is a placeholder (welcome is never called).
import prompts
from anthropic import Anthropic
from prompts import SYSTEM_PROMPT as BASE_SYSTEM
from shared import GREETING

client = Anthropic()


def welcome(name):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=300,
        system=BASE_SYSTEM,
        messages=[{"role": "user", "content": GREETING + " " + prompts.STYLE_NOTE + " " + name}],
    )
