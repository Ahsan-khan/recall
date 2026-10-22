# Case: triple_quoted
# Tests: triple-quoted literals (""" and ''') holding both quote kinds, real newlines, and a
# backslash-newline continuation inside the literal.
# Expected: the real newlines are part of the value (and the one before the closing quotes), the
# quotes are plain characters, and the backslash-newline is removed, joining two source lines.
from openai import OpenAI

client = OpenAI()

SYSTEM = """You are "Max", a helpful bot.
Say 'yes' or "no" only when asked a yes/no question.\
 This sentence continues the line above.
"""

EXAMPLES = '''Q: Is water wet?
A: "It depends."'''

reply = client.chat.completions.create(
    model="gpt-4o",
    messages=[
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": EXAMPLES},
    ],
)
