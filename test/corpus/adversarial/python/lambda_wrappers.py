# Case: lambda_wrappers (adversarial)
# Tests: an SDK call inside a lambda bound to a name and called with a literal; a lambda stored in
# a dict and called through the dict; and an SDK call inside a list comprehension.
# Expected: a lambda bound to a name is a function, so adv_one_word("Capital of France?") is a
# wrapper call site with the question filled in, and the lambda's own call site is dropped. The
# dict-stored lambda is only called through ADV_HANDLERS["short"], which SPEC 5 does not follow,
# so its own call site stays with "t" as a placeholder. In the comprehension, "question" changes
# on each pass, so it is dynamic ("built in a loop").
from anthropic import Anthropic

client = Anthropic()

adv_one_word = lambda q: client.messages.create(  # noqa: E731
    model="claude-haiku-4-5",
    max_tokens=16,
    system="Answer in one word.",
    messages=[{"role": "user", "content": q}],
)

ADV_HANDLERS = {
    "short": lambda t: client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=64,
        system="Summarise in one line.",
        messages=[{"role": "user", "content": "Text: " + t}],
    ),
}

QUESTIONS = ["Is water wet?", "Is fire hot?"]

adv_one_word("Capital of France?")
ADV_HANDLERS["short"]("A long story about a cat.")
answers = [
    client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=16,
        messages=[{"role": "user", "content": question}],
    )
    for question in QUESTIONS
]
