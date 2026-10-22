# Case: enum_values (adversarial)
# Tests: prompt text kept in Enum members: .value on a plain Enum and on a str-mixin Enum, a
# str-mixin member joined with + (it is a str), and str() of a str-mixin member.
# Expected: .value is the literal, and "Style: " + AdvTone.FORMAL is "Style: Use a formal tone."
# because the member is a str holding its value. str(AdvTone.FORMAL) is "AdvTone.FORMAL" in
# CPython (Enum.__str__), not the value, so showing "Use a formal tone." there would be wrong; it
# is a value filled in at runtime, shown as a placeholder like the f-string field {x} it equals.
from enum import Enum

from openai import OpenAI

client = OpenAI()


class AdvTone(str, Enum):
    FRIENDLY = "Use a friendly tone."
    FORMAL = "Use a formal tone."


class AdvTask(Enum):
    SUMMARY = "Summarise the text."
    TITLE = "Write a title."


def adv_enum_reply(text):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": AdvTask.SUMMARY.value + " " + AdvTone.FRIENDLY.value},
            {"role": "user", "content": "Style: " + AdvTone.FORMAL},
            {"role": "user", "content": str(AdvTone.FORMAL) + " " + text},
        ],
    )
