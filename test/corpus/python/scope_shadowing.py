# Case: scope_shadowing
# Tests: Python scoping: a parameter and a local assignment that shadow a module constant of the
# same name, and a module constant assigned after the function that uses it.
# Expected: SPEC 5 resolves a name to its binding. Inside answer_with_system, SYSTEM is the
# parameter (a placeholder); inside answer_locally it is the local assignment; inside answer_late,
# LATE_NOTE is the module constant, assigned once at module level (its place in the file does not
# matter: the function runs after the module has loaded). No function is called in the project.
from anthropic import Anthropic

client = Anthropic()

SYSTEM = "You are the default assistant."


def answer_with_system(SYSTEM, question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=SYSTEM,
        messages=[{"role": "user", "content": question}],
    )


def answer_locally(question):
    SYSTEM = "You are the local assistant."
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=SYSTEM,
        messages=[{"role": "user", "content": question}],
    )


def answer_late(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=LATE_NOTE,
        messages=[{"role": "user", "content": question}],
    )


LATE_NOTE = "You are the late assistant."
