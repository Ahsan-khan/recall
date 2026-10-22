# Case: anthropic_order_assistant
# Tests: part order when messages= is written before system=, a multi-turn list with an
# assistant prefill, and a single-quoted system literal.
# Expected: SPEC 2 says parts come in the order the model receives them: system first, then
# the messages in list order. So the system part is first even though it is written last.
from anthropic import Anthropic

client = Anthropic()

reply = client.messages.create(
    messages=[
        {"role": "user", "content": "Name three primary colours."},
        {"role": "assistant", "content": "Red, blue and"},
    ],
    system='Answer in one short line.',
    model="claude-haiku-4-5",
    max_tokens=50,
)
