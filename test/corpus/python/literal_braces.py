# Case: literal_braces
# Tests: text that looks like formatting but isn't: {name}, {0}, %s and %(name)s in plain strings
# that are never formatted (no f prefix, no .format, no % operator), and an f-string implicitly
# joined to a plain string that holds {braces}.
# Expected: SPEC 5: a plain string literal is one text segment with its runtime value, so its braces
# and percent signs are text, not placeholders. In implicit concatenation each piece keeps its own
# prefix: only the f-string piece has a placeholder ({user}); "{braces}" stays text.
from openai import OpenAI

client = OpenAI()

TEMPLATE_HELP = "Write {name} where the name goes, and {0} for the first item."


def explain_formats(user):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": TEMPLATE_HELP},
            {"role": "user", "content": "Explain what %s and %(name)s mean in Python."},
            {"role": "user", "content": f"Hi {user}. " "Keep {braces} as typed."},
        ],
    )
