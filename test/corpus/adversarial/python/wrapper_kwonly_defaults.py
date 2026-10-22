# Case: wrapper_kwonly_defaults (adversarial)
# Tests: a wrapper with a positional-only parameter and keyword-only parameters with defaults (one
# default is a module constant), called with the defaults, with one keyword overridden, and from
# inside an if __name__ == "__main__": block; plus the common "system = system or DEFAULT" line.
# Expected: SPEC 5 wrappers: every call of adv_summarize is visible and readable, so each one is
# its own call site with the defaults filled in, and the wrapper's own call site is dropped.
# adv_answer reassigns its parameter, which SPEC 5 makes dynamic ("assigned in more than one
# place"), so neither "You answer briefly." nor "You answer in detail." may be shown as its system.
from anthropic import Anthropic

client = Anthropic()

SUMMARY_SYSTEM = "You summarise documents."


def adv_summarize(text, /, *, style="plain", system=SUMMARY_SYSTEM):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        system=system,
        messages=[{"role": "user", "content": "Style: " + style + "\n" + text}],
    )


def adv_answer(question, system=None):
    system = system or "You answer briefly."
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        system=system,
        messages=[{"role": "user", "content": question}],
    )


adv_summarize("Doc A.")
adv_summarize("Doc B.", style="bullets")
adv_answer("What is DNS?")
adv_answer("What is TCP?", system="You answer in detail.")

if __name__ == "__main__":
    adv_summarize("Doc C.", system="You summarise contracts.")
