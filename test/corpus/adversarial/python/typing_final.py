# Case: typing_final (adversarial)
# Tests: constants annotated with typing.Final (bare, subscripted, through "import typing"), a
# ClassVar class attribute read through self, a bare annotation followed by one assignment, and a
# Final name that is assigned again (allowed at runtime; only a type checker objects).
# Expected: annotations do not change values, so each Final constant is its literal and LABEL
# (the bare "LABEL: str" binds nothing) is "Answer:". LIMIT is assigned twice, so SPEC 5 makes it
# dynamic; "Max 100 words." would be wrong.
import typing
from typing import ClassVar, Final

from anthropic import Anthropic

client = Anthropic()

SYSTEM: Final = "You are a tax assistant."
DISCLAIMER: Final[str] = "This is not tax advice."
STYLE: typing.Final[str] = "Use plain words."
LABEL: str
LABEL = "Answer:"
LIMIT: Final = "Max 100 words."
LIMIT = "Max 50 words."


class AdvTaxBot:
    PERSONA: ClassVar[str] = "Speak like a patient accountant."

    def adv_tax_answer(self, question):
        return client.messages.create(
            model="claude-sonnet-4-5",
            max_tokens=400,
            system=SYSTEM + " " + self.PERSONA + " " + STYLE,
            messages=[{"role": "user", "content": LABEL + " " + question + " " + DISCLAIMER + " " + LIMIT}],
        )
