# Case: dedent_tabs (adversarial)
# Tests: textwrap.dedent and inspect.cleandoc over tab indents: tab-only indents, a tab followed by
# spaces, a line with spaces next to a line with a tab, a \t escape at column 0 next to a real
# tab, a one-line literal whose lines come from \n escapes, and cleandoc over tabs.
# Expected (CPython 3.12 and 3.14 agree on all of these): dedent removes the longest common prefix
# of whitespace, comparing tabs and spaces as different characters, and it works on the decoded
# value, so the \t escape counts as indent and the \n escapes split lines. cleandoc runs
# expandtabs() first, so its tabs become spaces (8-column stops): "Deeper line." keeps 8 spaces.
# Written by a script: the tabs are real tab characters.
import inspect
import textwrap
from textwrap import dedent

from anthropic import Anthropic

client = Anthropic()

TAB_SYSTEM = textwrap.dedent("""
	You write release notes.
		Use the past tense.
	Keep it short.
""")

MIXED = dedent("""\
	    Line A.
	  Line B.
""")

NO_MARGIN = dedent("""\
    Four spaces.
	One tab.
""")

ESCAPED_TAB = dedent("""\
\tEscaped tab line.
	Real tab line.
""")

ONE_LINE = dedent("    First.\n    Second.")

CLEANED = inspect.cleandoc("""
	Tab line.
		Deeper line.
""")


def adv_release_notes(changes):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=700,
        system=TAB_SYSTEM,
        messages=[
            {"role": "user", "content": MIXED + NO_MARGIN},
            {"role": "user", "content": ESCAPED_TAB + ONE_LINE},
            {"role": "user", "content": CLEANED + "\n" + changes},
        ],
    )
