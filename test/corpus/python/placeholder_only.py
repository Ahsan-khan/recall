# Case: placeholder_only
# Tests: a call whose only prompt piece is a function parameter, in a function that is never
# called.
# Expected: the parameter is a placeholder (SPEC 5) and the function's own call site is kept
# because nothing calls it. Corpus convention for SPEC 2's status: "complete" means no dynamic
# segment, so a prompt made only of placeholders is complete (it is fully understood).
from openai import OpenAI

client = OpenAI()


def forward_question(question):
    return client.responses.create(model="gpt-5", input=question)
