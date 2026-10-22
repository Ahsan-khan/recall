# Case: named_escapes (adversarial)
# Tests: \N{...} escapes: in a plain string, in lower case, inside an f-string (where the braces
# belong to the escape, not to a field), and in raw strings (where \N is plain text, and in a raw
# f-string the braces after it are a field).
# Expected: "\N{BULLET}" is U+2022 and "\N{em dash}" is U+2014 (Python looks names up without
# regard to case). In f"\N{BULLET} {item}" only {item} is a field. r"\N{BULLET}" is the 10 typed
# characters. In rf"\N{item}" the text is backslash + N and {item} is a field.
from anthropic import Anthropic

client = Anthropic()

BULLET_LINE = "\N{BULLET} Point one"
RAW_NAMED = r"\N{BULLET} stays as typed"
DASH = "\N{em dash}"


def adv_named(item):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=100,
        system=BULLET_LINE + " " + RAW_NAMED + DASH,
        messages=[
            {"role": "user", "content": f"\N{BULLET} {item}"},
            {"role": "user", "content": rf"\N{item}"},
        ],
    )
