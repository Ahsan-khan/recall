# Case: mutable_default_history (adversarial)
# Tests: the classic shared mutable default: a wrapper appends to a default list and sends it.
# Expected: the default list is created once and shared by every call, so the second call sends
# both questions ("First question?" then "Second question?"). The messages depend on earlier
# calls, so they are dynamic; a call site showing only "Second question?" would hide a message the
# model receives.
from anthropic import Anthropic

client = Anthropic()


def adv_history_chat(question, history=[]):
    history.append({"role": "user", "content": question})
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        messages=history,
    )


adv_history_chat("First question?")
adv_history_chat("Second question?")
