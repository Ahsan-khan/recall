# Case: decorated_wrappers (adversarial)
# Tests: project decorators that change values: a helper whose decorator upper-cases its result,
# and a wrapper whose decorator prepends text to the prompt before calling it.
# Expected: adv_loud_system() returns "YOU ARE CALM." at runtime, so it is not a simple helper
# (SPEC 5) and is dynamic; "You are calm." would be wrong. adv_prefixed_ask is bound to the
# decorator's inner function, so adv_prefixed_ask("Hi") sends "PREFIX: Hi", not "Hi". The wrapped
# function is only called through the decorator's fn parameter, which the scanner does not follow,
# so its own call site stays with "prompt" as a placeholder, and no call site may show "Hi" alone.
import functools

from anthropic import Anthropic

client = Anthropic()


def adv_shout(fn):
    @functools.wraps(fn)
    def inner(*args, **kwargs):
        return fn(*args, **kwargs).upper()
    return inner


@adv_shout
def adv_loud_system():
    return "You are calm."


def adv_prefixer(fn):
    @functools.wraps(fn)
    def inner(prompt):
        return fn("PREFIX: " + prompt)
    return inner


@adv_prefixer
def adv_prefixed_ask(prompt):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=100,
        system=adv_loud_system(),
        messages=[{"role": "user", "content": prompt}],
    )


adv_prefixed_ask("Hi")
