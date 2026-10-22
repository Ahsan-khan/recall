# Case: dedent_line_separators (adversarial)
# Tests: textwrap.dedent over text holding characters that some line splitters treat as line
# breaks but Python's dedent does not: U+2028 (written as an escape), U+2029 (written as the raw
# character), a carriage return and U+0085 (escapes).
# Expected (CPython 3.12 and 3.14 agree): dedent splits lines at "\n" only, so the indent after
# U+2028, U+2029, "\r" or U+0085 is part of the same line's content and is kept.
# Written by a script: the PARAGRAPH literal holds a raw U+2029 character.
import textwrap

from openai import OpenAI

client = OpenAI()

SEPARATED = textwrap.dedent("""\
    First line.\u2028    Second part, same line for Python.
    Third line.
""")

PARAGRAPH = textwrap.dedent("""\
    Para one.     Para one, continued.
    Para two.
""")

CARRIAGE = textwrap.dedent("    Alpha\r    Beta\n    Gamma")

NEL = textwrap.dedent("    One\x85    Two\n    Three")


def adv_separators(question):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": SEPARATED},
            {"role": "user", "content": CARRIAGE + "\n" + NEL},
            {"role": "user", "content": PARAGRAPH + question},
        ],
    )
