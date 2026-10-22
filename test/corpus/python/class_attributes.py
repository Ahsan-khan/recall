# Case: class_attributes
# Tests: names resolved through class attributes (self.X, cls.X, ClassName.X), a module constant,
# and an instance attribute set in __init__.
# Expected: SPEC 5 resolves self.X / cls.X / ClassName.X when X is assigned a literal in the class
# body, and module-level single assignments. self.persona is set in __init__, not in the class
# body, so it is dynamic. "notes" is a parameter, so it is a placeholder; the methods are never
# called, so each call site is kept.
from anthropic import Anthropic

TONE = "Always be polite."


class Summarizer:
    SYSTEM = "You summarise meeting notes into five bullets."
    FOOTER = "End with a one-line action list."

    def __init__(self):
        self.client = Anthropic()
        self.persona = "You are upbeat."

    def summarize_notes(self, notes):
        return self.client.messages.create(
            model="claude-sonnet-4-5",
            max_tokens=800,
            system=self.SYSTEM + " " + TONE + " " + self.persona,
            messages=[{"role": "user", "content": notes + "\n\n" + Summarizer.FOOTER}],
        )

    @classmethod
    def quick_summary(cls, client):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=100,
            system=cls.SYSTEM,
            messages=[{"role": "user", "content": "Summarise: nothing happened."}],
        )
