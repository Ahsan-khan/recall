# Case: openai_completions_vs_chat
# Tests: the legacy completions.create(prompt=...) next to chat.completions.create.
# Expected: "completions.create" is a suffix of "chat.completions.create", so a scanner that
# matches chain suffixes must pick the most specific API: the chat call is reported once, as
# chat completions, and the legacy call is reported once, with its prompt= text.
from openai import OpenAI

client = OpenAI()

tagline = client.completions.create(
    model="gpt-3.5-turbo-instruct",
    prompt="Write a tagline for an ice cream shop.",
    max_tokens=20,
)

chat = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Write a tagline for a bakery."}],
)
