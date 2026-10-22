# Case: replace_count (adversarial)
# Tests: str.replace on a constant: with two arguments, with a positional count, and with count=
# as a keyword (accepted from Python 3.13; a TypeError before).
# Expected: two arguments replace every NAME (exact). A count limits the replacements, so the
# positional and keyword forms are not "every NAME"; the only text the keyword line can send is
# "Name: Cy. Again: NAME.". Replacing every NAME there would be wrong, so (like the positional
# count) it is dynamic.
from openai import OpenAI

client = OpenAI()

TEMPLATE = "Name: NAME. Again: NAME."


def adv_replace(question):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": TEMPLATE.replace("NAME", "Ada")},
            {"role": "user", "content": TEMPLATE.replace("NAME", "Bob", 1)},
            {"role": "user", "content": TEMPLATE.replace("NAME", "Cy", count=1) + " " + question},
        ],
    )
