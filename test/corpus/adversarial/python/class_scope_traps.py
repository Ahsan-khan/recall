# Case: class_scope_traps (adversarial)
# Tests: Python scoping around classes: a method reading a bare name that exists both at module
# level and in the class body; a class attribute that __init__ shadows on the instance; and a
# base-class method reading self.SYSTEM where a subclass redefines SYSTEM.
# Expected: a method body does not see class-body names, so PROMPT is the module's
# "Module-level prompt." ("Class-level prompt." would be wrong). self.SYSTEM is the instance
# value set in __init__ (dynamic, as in the corpus class_attributes case), while
# AdvScopeBot.SYSTEM is still the class literal. In AdvBaseAgent, self may be an AdvChildAgent, so
# self.SYSTEM is dynamic; AdvBaseAgent.SYSTEM is "Base agent.".
from anthropic import Anthropic

client = Anthropic()

PROMPT = "Module-level prompt."


class AdvScopeBot:
    PROMPT = "Class-level prompt."
    SYSTEM = "Class system."

    def __init__(self):
        self.SYSTEM = "Instance system."

    def adv_scope_answer(self, question):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=200,
            system=PROMPT + " " + self.SYSTEM,
            messages=[{"role": "user", "content": question + " " + AdvScopeBot.SYSTEM}],
        )


class AdvBaseAgent:
    SYSTEM = "Base agent."

    def adv_base_run(self, question):
        return client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=200,
            system=self.SYSTEM,
            messages=[{"role": "user", "content": question + " " + AdvBaseAgent.SYSTEM}],
        )


class AdvChildAgent(AdvBaseAgent):
    SYSTEM = "Child agent."
