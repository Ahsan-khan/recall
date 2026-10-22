# Case: append_messages
# Tests: a messages list built by .append() calls in straight-line code before the call, and the
# same list built by .append() inside a for loop.
# Expected: SPEC 5: straight-line appends give one part per item, in append order, with slots
# messages[0..3] by final position. A list appended in a loop is "anything else": one dynamic
# part (role "*", slot "messages", expr the list's name), so that call is unresolved.
from openai import OpenAI

client = OpenAI()


def tutor_once(question):
    messages = [{"role": "system", "content": "You are a math tutor."}]
    messages.append({"role": "user", "content": "What is 2 + 2?"})
    messages.append({"role": "assistant", "content": "4"})
    messages.append({"role": "user", "content": question})
    return client.chat.completions.create(model="gpt-4o", messages=messages)


def tutor_history(turns):
    messages = [{"role": "system", "content": "You are a math tutor."}]
    for turn in turns:
        messages.append({"role": "user", "content": turn})
    return client.chat.completions.create(model="gpt-4o", messages=messages)
