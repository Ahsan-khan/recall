# Case: wrapper_param_fields
# Tests: wrapper parameters used inside an f-string field, a .format field, a % field and an
# f-string under textwrap.dedent; each wrapper is called once with a literal.
# Expected: at each wrapper call site the caller's text fills the field exactly as Python does
# (deviation 1 in notes/integrate.md): str() of a str is the str, and the dedent margin is the
# same with "fish" in place. The wrappers' own call sites are dropped (all calls are seen).
import textwrap

from anthropic import Anthropic

client = Anthropic()


def ask_f(topic):
    return client.messages.create(model="m", max_tokens=50, system=f"Write about {topic}.", messages=[{"role": "user", "content": "Go."}])


def ask_format(topic):
    return client.messages.create(model="m", max_tokens=50, system="Write about {}.".format(topic), messages=[{"role": "user", "content": "Go."}])


def ask_percent(topic):
    return client.messages.create(model="m", max_tokens=50, system="Write about %s." % topic, messages=[{"role": "user", "content": "Go."}])


def ask_dedent(topic):
    return client.messages.create(model="m", max_tokens=50, system=textwrap.dedent(f"""\
        Write about {topic}.
          Be brief.
        """), messages=[{"role": "user", "content": "Go."}])


ask_f("cats")
ask_format("dogs")
ask_percent("birds")
ask_dedent("fish")
