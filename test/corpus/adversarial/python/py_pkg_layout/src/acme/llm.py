# Project: py_pkg_layout (src/acme/llm.py)
# Tests: the innermost wrapper; adv_complete(system, prompt) sends both parameters to Claude.
from anthropic import Anthropic

_client = Anthropic()


def adv_complete(system, prompt):
    return _client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=600,
        system=system,
        messages=[{"role": "user", "content": prompt}],
    )
