# Case: class_attr_writes (adversarial)
# Tests: class attributes changed after the class body: through cls.X = ... in a classmethod that
# is called at module level, and through ClassName.X += ... at module level; read as ClassName.X
# and as self.X.
# Expected: both attributes hold other text when the methods run ("You are reconfigured." and
# "Note. (beta)"), so SPEC 5 makes them dynamic; the class-body literals would be wrong.
from anthropic import Anthropic

client = Anthropic()


class AdvConfigurable:
    SYSTEM = "Original system."

    @classmethod
    def adv_configure(cls, text):
        cls.SYSTEM = text

    def adv_configured_ask(self, question):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=200,
            system=AdvConfigurable.SYSTEM,
            messages=[{"role": "user", "content": question + " " + AdvNotes.NOTE}],
        )

    def adv_configured_self(self, question):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=200,
            system=self.SYSTEM,
            messages=[{"role": "user", "content": question}],
        )


class AdvNotes:
    NOTE = "Note."


AdvNotes.NOTE += " (beta)"
AdvConfigurable.adv_configure("You are reconfigured.")
