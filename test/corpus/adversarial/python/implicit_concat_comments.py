# Case: implicit_concat_comments (adversarial)
# Tests: parenthesised implicit concatenation with comments and a blank line between the pieces,
# mixed quote styles, a backslash line continuation between two pieces, an f-string piece next to
# plain and raw pieces followed by "+ text", and .format() called on an implicit concatenation
# (with and without parentheses).
# Expected: adjacent literals are one string, so the pieces join in order. In
# "Hi {who}, " "see {who}.".format(...) the method applies to the joined string, not only to the
# last piece. r"Keep \n and \t as typed." keeps its backslashes.
from openai import OpenAI

client = OpenAI()

SYSTEM = (
    "You are a careful editor. "  # rule one
    # a full-line comment between two pieces
    "Fix grammar only. "
    'Keep the author\'s voice. '

    """Never add facts."""
)

FOOTER = "Line one, " \
    "line two."


def adv_edit(text, audience):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": (
                f"Edit for {audience}. "  # an f-string piece
                "Return only the text.\n"
                r"Keep \n and \t as typed."
                "\n" + text
            )},
            {"role": "assistant", "content": FOOTER},
            {"role": "user", "content": ("Hello {name}. " "Bye {name}.").format(name=audience)},
            {"role": "user", "content": "Hi {who}, " "see {who}.".format(who=audience)},
        ],
    )
