# Case: functools_partial (adversarial)
# Tests: functools.partial over a wrapper (which is also called directly) and over the SDK method
# itself, then called later.
# Expected: SPEC 5 wrappers: the direct call adv_ask_partial("Write a haiku.") is its own call
# site with the default system. adv_ask_partial is also handed to partial(), so it is called in a
# way the scanner does not follow: its own call site stays, with both parameters as placeholders.
# partial(client.messages.create, ...) sends a prompt when send_terse(...) runs; SPEC 0 says no AI
# call may be skipped silently, so it is at least an unresolved-call issue at the partial() line.
import functools
from functools import partial

from anthropic import Anthropic

client = Anthropic()


def adv_ask_partial(prompt, system="You are a helpful assistant."):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=system,
        messages=[{"role": "user", "content": prompt}],
    )


adv_formal = partial(adv_ask_partial, system="You are formal.")
adv_formal("Write a memo.")
adv_ask_partial("Write a haiku.")

send_terse = functools.partial(
    client.messages.create,
    model="claude-haiku-4-5",
    max_tokens=64,
    system="Be terse.",
)
send_terse(messages=[{"role": "user", "content": "Explain DNS."}])
