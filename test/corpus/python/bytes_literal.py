# Case: bytes_literal
# Tests: a bytes literal (b"...") in a prompt slot, next to a normal string.
# Expected: SPEC 5: a bytes literal is a dynamic segment ("bytes, not text") whose expr is the
# literal as written; the str literal stays text. One readable text plus one dynamic: partial.
from openai import OpenAI

client = OpenAI()

reply = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[
        {"role": "system", "content": "You echo what you receive."},
        {"role": "user", "content": b"raw bytes prompt"},
    ],
)
