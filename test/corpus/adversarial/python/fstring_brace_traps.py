# Case: fstring_brace_traps (adversarial)
# Tests: f-string braces next to fields: {{{name}}} (a literal brace on each side of a field),
# {{{{double}}}}, fields whose expression is a brace string, a field spanning lines in a
# single-quoted f-string (Python 3.12), and "\{" written by mistake for a literal brace.
# Expected: {{ and }} are literal braces, so {{{name}}} is "{" + field + "}" and {{{{double}}}} is
# the text "{{double}}". In Python 3.12 "\{" is an invalid escape (a SyntaxWarning): the backslash
# stays and {name} is still a field.
from openai import OpenAI

client = OpenAI()


def adv_braces(name, amount, items):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": f"Use {{{name}}} as the variable and {{literal}} as text."},
            {"role": "user", "content": f"Total: {
                amount
            } euros"},
            {"role": "user", "content": f"{'{'}open and close{'}'}"},
            {"role": "user", "content": f"Items: {items!r} and {{{{double}}}}"},
            {"role": "user", "content": f"Escaped by mistake: \{name}"},
        ],
    )
