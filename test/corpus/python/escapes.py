# Case: escapes
# Tests: Python escape decoding: \n \t \r \\ \' \" \a \b \f \v, \xhh, \uXXXX, \UXXXXXXXX, octal \101,
# an unknown escape (\d) and a backslash-newline continuation.
# Expected: SPEC 5 rules. \x41 and \101 are "A", \u00e9 is "é", \U0001F600 is "😀", \r is a carriage
# return, \a \b \f \v are the control characters U+0007 U+0008 U+000C U+000B, the unknown escape \d
# keeps its backslash, and the backslash-newline inside input= is removed (it joins the lines).
from openai import OpenAI

client = OpenAI()

result = client.responses.create(
    model="gpt-5",
    instructions="Line one\nLine\ttwo \\ backslash \'single\' \"double\" \x41\u00e9\U0001F600 \101\102 cr\r bell\a back\b feed\f vtab\v regex \d+ done",
    input='Join these \
words',
)
