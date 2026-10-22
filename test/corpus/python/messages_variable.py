# Case: messages_variable
# Tests: a messages list literal assigned to a local name first, with contents from a local
# constant and a parameter, then passed as messages=msgs.
# Expected: the name has one unconditional assignment before the use (SPEC 5), so the list is
# read item by item, exactly as if it were written inline.
from openai import OpenAI

client = OpenAI()


def label_review(review_text):
    instructions = "Label the review as positive, neutral or negative."
    msgs = [
        {"role": "system", "content": instructions},
        {"role": "user", "content": review_text},
        {"role": "assistant", "content": "Label:"},
    ]
    return client.chat.completions.create(model="gpt-4o-mini", messages=msgs)
