# Case: openai_chat_basic
# Tests: OpenAI chat.completions.create with a developer message and a user message.
# Expected: each list item is one part with its own role, in list order (SPEC 3, shape
# "messages"). Both contents are literals, so the status is complete.
from openai import OpenAI

client = OpenAI()

completion = client.chat.completions.create(
    model="gpt-4.1",
    messages=[
        {"role": "developer", "content": "Reply only with valid JSON."},
        {"role": "user", "content": "List two fruits."},
    ],
)
print(completion.choices[0].message.content)
