# Case: openai_responses
# Tests: responses.create with instructions plus a string input, and with input given as a
# list of messages.
# Expected: instructions come first (SPEC 2). A string input is one part; corpus convention:
# its role is "user", because OpenAI treats a string input as a user message. A list input
# gives one part per item, with slots input[0].content, input[1].content.
from openai import OpenAI

client = OpenAI()

first = client.responses.create(
    model="gpt-5",
    instructions="You are a terse librarian.",
    input="Recommend one book about rivers.",
)

second = client.responses.create(
    model="gpt-5",
    input=[
        {"role": "developer", "content": "Answer in French."},
        {"role": "user", "content": "What is the capital of Peru?"},
    ],
)
