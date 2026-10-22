# Case: raw_strings
# Tests: raw literals r"..." and R'...', a raw string holding \' (which does not end it), and a
# raw f-string rf"..." with a placeholder, doubled braces and a backslash-n.
# Expected: SPEC 5: raw strings keep every backslash ("\U", "\n", "\d", "\'" stay as written).
# In rf-strings {{ }} still decode to { } (that is f-string syntax), and {user_regex} is a
# placeholder.
from anthropic import Anthropic

client = Anthropic()

PATTERN_HELP = r"Match paths like C:\Users\name\notes.txt and \d{3}-\d{4}."
QUOTE_HELP = R'Say \'hi\' exactly.'


def regex_helper(user_regex):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=400,
        system=PATTERN_HELP + " " + QUOTE_HELP,
        messages=[{"role": "user", "content": rf"Explain \b{user_regex}\b and {{literal}} \n"}],
    )
