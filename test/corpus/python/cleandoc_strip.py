# Case: cleandoc_strip
# Tests: inspect.cleandoc on an indented triple-quoted literal, and .strip() / .rstrip() /
# .lstrip() on literals.
# Expected (computed with CPython's algorithms): cleandoc strips the first line's leading
# spaces, removes the smallest indent of the later non-blank lines (4 here) from every later
# line, then drops leading and trailing blank lines. So the extra-indented line keeps 4 spaces
# and the closing-quote line disappears. strip / rstrip / lstrip remove only the outer
# whitespace on their side.
import inspect

from anthropic import Anthropic

client = Anthropic()

SYSTEM = inspect.cleandoc("""
    You are a travel planner.
        Suggest at most three places.
    Mention the best season.
    """)

GREETING = "   Hello there!   ".strip()
TAIL = "\n\nPlan the trip now.   ".rstrip()
LEAD = "   Budget: tight.".lstrip()


def plan_city_trip(city):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=600,
        system=SYSTEM,
        messages=[{"role": "user", "content": GREETING + " " + LEAD + " City: " + city + TAIL}],
    )
