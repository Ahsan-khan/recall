# Project: py-wrappers (llm/client.py)
# Tests: the innermost wrapper. complete(system, prompt) sends both parameters to Claude.
# Expected: every call of complete() in the project is visible and readable, so this call site is
# replaced by one call site per outermost caller (see expected.json) and is not listed itself.
from anthropic import Anthropic

_client = Anthropic()


def complete(system, prompt):
    response = _client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1024,
        system=system,
        messages=[{"role": "user", "content": prompt}],
    )
    return response.content[0].text
