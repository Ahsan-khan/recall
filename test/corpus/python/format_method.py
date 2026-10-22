# Case: format_method
# Tests: str.format on a literal and on a module constant, with auto-numbered {}, numbered {0},
# named {kind} fields and an escaped {{braces}} pair.
# Expected: SPEC 5 turns each field into a placeholder whose expr is the matching argument
# expression: {} -> brand then partner, {0} -> length, {kind} -> kind, {topic} -> subject.
# "{{braces}}" is literal text "{braces}". All arguments are parameters (never called).
from openai import OpenAI

client = OpenAI()

STORY_TEMPLATE = "Write a {0}-word {kind} about {topic}. Keep {{braces}} as they are."


def write_story(length, kind, subject, brand, partner):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": "You write for {} and {}.".format(brand, partner)},
            {"role": "user", "content": STORY_TEMPLATE.format(length, kind=kind, topic=subject)},
        ],
    )
