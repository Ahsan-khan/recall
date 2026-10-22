# Case: concat_implicit_join
# Tests: implicit adjacent-literal concatenation inside parentheses (with a comment between the
# pieces), "+" concatenation with a name, "\n".join over a list literal, and " | ".join over a
# list holding a literal and a parameter.
# Expected: SPEC 5 concatenates the pieces in order. Implicit concatenation binds before "+", so
# SYSTEM is the two literals followed by RULES. Each join interleaves its separator between
# the elements; "question" is a parameter, so it is a placeholder.
import anthropic

client = anthropic.Anthropic()

RULES = "\n".join([
    "1. Be honest.",
    "2. Be brief.",
    "3. Cite sources.",
])

SYSTEM = (
    "You are a research assistant. "  # who
    'Follow these rules:\n'
    + RULES
)


def research_question(question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1000,
        system=SYSTEM,
        messages=[{"role": "user", "content": " | ".join(["Question", question])}],
    )
