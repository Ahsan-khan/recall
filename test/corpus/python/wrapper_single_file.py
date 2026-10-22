# Case: wrapper_single_file
# Tests: a one-level wrapper (ask_claude_once) called twice in the same file with literals, and
# a wrapper that is never called (unused_trivia_wrapper).
# Expected: SPEC 5 (wrappers): each call of ask_claude_once becomes its own call site (line =
# the wrapper call), with the literal argument in place of the parameter. Every call of it is
# visible, so its own call site is dropped. unused_trivia_wrapper is never called, so its own
# call site is kept and "question" stays a placeholder.
from anthropic import Anthropic

client = Anthropic()


def ask_claude_once(prompt):
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=256,
        messages=[{"role": "user", "content": prompt}],
    )
    return response.content[0].text


def unused_trivia_wrapper(question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=256,
        system="You answer trivia.",
        messages=[{"role": "user", "content": question}],
    )


capital = ask_claude_once("What is the capital of Japan?")
river = ask_claude_once("Name the longest river in Africa.")
