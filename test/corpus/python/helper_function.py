# Case: helper_function
# Tests: a simple helper (one return expression, no branches) called with a literal argument,
# and a helper with an if statement.
# Expected: SPEC 5: the simple helper is evaluated with its argument substituted, giving plain
# text. The helper with a branch is not simple, so its call is dynamic ("built by a function
# call") with the call text as expr. One text part plus one dynamic part: partial.
from openai import OpenAI

client = OpenAI()


def build_haiku_prompt(topic):
    return "Write a haiku about " + topic + ". Use a seasonal word."


def build_mood_prompt(mood):
    if mood == "happy":
        return "Write something cheerful."
    return "Write something calm."


poem = client.chat.completions.create(
    model="gpt-4o",
    messages=[
        {"role": "user", "content": build_haiku_prompt("autumn rain")},
        {"role": "user", "content": build_mood_prompt("happy")},
    ],
)
