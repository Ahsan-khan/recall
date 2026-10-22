# Case: method_override_dispatch (adversarial)
# Tests: methods called through self when a subclass overrides them: a wrapper method
# (self.adv_write(...)) and a helper method (self.adv_persona()), both redefined by a subclass;
# plus a call of the base method through an instance of the subclass.
# Expected: self may be an instance of any subclass, so self.adv_write("the sea") may run either
# adv_write; here only AdvPoemWriter is created, so it always sends "Poem about the sea". Reading it
# as a call of AdvBaseWriter.adv_write would show "Essay about the sea", which this program never
# sends, so both adv_write methods keep their own call sites with "topic" as a placeholder.
# self.adv_persona() may return either persona, so in adv_chat's own call site (kept, because
# adv_chat is also stored in ADV_CALLBACKS) it is dynamic. AdvPirateBot().adv_chat(...) runs the
# pirate persona, so that wrapper call site is exact.
from anthropic import Anthropic

client = Anthropic()


class AdvBaseWriter:
    def adv_write(self, topic):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=300,
            system="You write essays.",
            messages=[{"role": "user", "content": "Essay about " + topic}],
        )

    def adv_daily(self):
        return self.adv_write("the sea")


class AdvPoemWriter(AdvBaseWriter):
    def adv_write(self, topic):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=300,
            system="You write poems.",
            messages=[{"role": "user", "content": "Poem about " + topic}],
        )


class AdvBaseBot:
    def adv_persona(self):
        return "You are a generic bot."

    def adv_chat(self, question):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=300,
            system=self.adv_persona(),
            messages=[{"role": "user", "content": question}],
        )


class AdvPirateBot(AdvBaseBot):
    def adv_persona(self):
        return "You are a pirate."


ADV_CALLBACKS = [AdvBaseBot().adv_chat]
AdvPoemWriter().adv_daily()
AdvPirateBot().adv_chat("Where is the treasure?")
