# Case: dedent_fstring_wrapper (adversarial)
# Tests: textwrap.dedent over an f-string whose field is a wrapper parameter, called once with a
# value that holds a line break and no indent, and once with a one-line value.
# Expected: dedent runs on the finished string. "Line B" starts at column 0, so the common margin
# is empty and nothing is removed (whitespace-only lines still become empty). With "Single line"
# the margin is 12 spaces. Dedenting the template first and inserting the value afterwards would
# give the second answer for both calls.
import textwrap

from anthropic import Anthropic

client = Anthropic()


def adv_summarise_block(body):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        messages=[{"role": "user", "content": textwrap.dedent(f"""
            Summarise:
            {body}
            Keep it short.
        """)}],
    )


adv_summarise_block("Line A\nLine B")
adv_summarise_block("Single line")
