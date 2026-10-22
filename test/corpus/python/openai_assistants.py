# Case: openai_assistants
# Tests: beta.assistants.create and beta.assistants.update, both with instructions=.
# Expected: SPEC 3 lists create and update as the assistants API with one "instructions" slot.
# update takes the assistant id positionally; only instructions is prompt text.
from openai import OpenAI

client = OpenAI()

assistant = client.beta.assistants.create(
    name="Math Tutor",
    instructions="You are a personal math tutor. Show your working.",
    model="gpt-4o",
)

client.beta.assistants.update(
    assistant.id,
    instructions="You are a personal math tutor. Keep answers under 100 words.",
)
