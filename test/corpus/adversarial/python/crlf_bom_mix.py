# Case: crlf_bom_mix (adversarial)
# Tests: a UTF-8 BOM file with CR LF line endings holding: a triple-quoted string with emoji and
# CJK, a backslash + CR LF continuation inside a one-line string, a raw triple-quoted string whose
# line ends in a backslash, a dedent whose literal starts with a backslash + CR LF, and a
# triple-quoted f-string spanning lines.
# Expected: Python reads every CR LF as LF before tokenizing, so values hold "\n" only. The
# continuation removes the backslash and the line break but keeps the next line's leading spaces.
# In the raw string the backslash before the line break stays, followed by "\n". textSources
# checks each text segment's byte range in the raw file (BOM counted).
# Written by a script: BOM and CR LF on every line.
import textwrap

from openai import OpenAI

client = OpenAI()

SYSTEM = """You translate support replies.
Keep emoji like 🎉 and 你好 exactly.
"""

CONTINUED = "Line one \
      continues here."

RAW_BLOCK = r"""C:\path\
next"""

DEDENTED = textwrap.dedent("""\
    Step 1.
      Step 2.
""")


def adv_translate(text):
    return client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": SYSTEM + CONTINUED},
            {"role": "user", "content": RAW_BLOCK},
            {"role": "user", "content": DEDENTED + f"""Text:
{text}
End."""},
        ],
    )
