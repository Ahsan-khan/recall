# Case: string_ops_traps (adversarial)
# Tests: string operations on literals that SPEC 5 does not list (repetition, .upper(), slicing,
# .removeprefix()) next to the strip family it does list, with a chars argument.
# Expected: "=" * 12 is twelve "=" (exact; repetition by a literal count is computable).
# .strip("x") removes only "x" characters, so " Keep the core. " keeps its spaces;
# .lstrip("# ") removes any leading "#" or space. .upper(), slicing and .removeprefix() are
# "everything else" (SPEC 5) and dynamic, never the literal they start from.
from openai import OpenAI

client = OpenAI()

DIVIDER = "=" * 12
SHOUT = "be concise".upper()
TRIMMED = "xx Keep the core. xx".strip("x")
HEADING = "## Heading".lstrip("# ")
FIRST_WORD = "Hello world"[:5]
UNQUOTED = "> Quoted line".removeprefix("> ")
PLAIN = "   Plain strip.   ".strip()


def adv_string_ops(question):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": DIVIDER + "\n" + SHOUT},
            {"role": "user", "content": TRIMMED + "|" + HEADING + "|" + PLAIN},
            {"role": "user", "content": FIRST_WORD + " " + UNQUOTED + " " + question},
        ],
    )
