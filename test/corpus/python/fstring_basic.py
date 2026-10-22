# Case: fstring_basic
# Tests: f-string placeholders with a conversion (!r), format specs (:>5, :.1%), the debug
# form (=), and doubled braces.
# Expected: SPEC 5 keeps each expression exactly, including "!r", ":fmt" and "=", so the
# placeholders are {{name!r}}, {{score:>5}}, {{ratio:.1%}} and {{score=}}. "{{json}}" in the
# source is an escaped brace pair: the runtime text is "{json}", not a placeholder.
from anthropic import Anthropic

client = Anthropic()


def score_report(name, score, ratio):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=300,
        messages=[
            {
                "role": "user",
                "content": f"Student {name!r} scored {score:>5} ({ratio:.1%}). Debug: {score=}. Format as {{json}}.",
            }
        ],
    )
