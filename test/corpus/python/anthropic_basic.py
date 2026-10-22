# Case: anthropic_basic
# Tests: the plainest Anthropic call, with a literal system string and one literal user message.
# Expected: both literals are read exactly as written. The system part comes first (SPEC 2),
# then the message. No placeholder or dynamic piece, so the status is complete.
import anthropic

client = anthropic.Anthropic()

message = client.messages.create(
    model="claude-sonnet-4-5",
    max_tokens=1024,
    system="You are a friendly support agent for Acme Cloud.",
    messages=[
        {"role": "user", "content": "How do I reset my password?"},
    ],
)
print(message.content)
