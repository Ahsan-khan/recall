# Case: fstring_specs_quotes (adversarial)
# Tests: f-string fields that are hard to split (Python 3.12, PEP 701): format specs with commas,
# a conversion plus a spec, a nested-field spec, a datetime spec holding ":" and "%", a "="
# debug field with spaces, "!=" inside the expression, a lambda in parentheses, a string holding
# ":" or "}" inside the field, a backslash inside the field, an emoji fill character, doubled
# braces next to a field, and a multi-line field with a comment.
# Expected: each {...} is one placeholder whose expr is the exact text between its braces
# (SPEC 5); every other character is text, with {{left}} decoding to {left}.
from openai import OpenAI

client = OpenAI()


def adv_report(amount, name, items, quote, value, score, width, precision, ts, data, a, b, lines, n, x):
    return client.responses.create(
        model="gpt-5",
        instructions=f"Total: {amount:,.2f} USD. Name: {name!r:>10}. Items: {', '.join(items)}.",
        input=[
            {"role": "user", "content": f'He said "{quote}" and {{left}} {value = }'},
            {"role": "user", "content": f"Score {score:{width}.{precision}f} at {ts:%Y-%m-%d %H:%M}"},
            {"role": "user", "content": f"Key {data['a:b']} / {data["}"]} / {a != b} / {(lambda v: v * 2)(n)}"},
            {"role": "user", "content": f"Lines:\n{'\n'.join(lines)}\nPad: {x:🎉^9}"},
            {"role": "user", "content": f"""Result: {
                len(lines)  # a comment inside the field
            } done"""},
        ],
    )
