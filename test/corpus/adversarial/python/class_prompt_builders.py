# Case: class_prompt_builders (adversarial)
# Tests: prompts built by classes: a @staticmethod helper with one return, a @classmethod helper
# that joins a class tuple, a class attribute built from an earlier class attribute inside the
# class body, and a method wrapper called through self from another method.
# Expected: SPEC 5 simple helpers and class attributes. Each helper body is one return expression
# with no branches, so it is evaluated with its arguments. Class-body code sees earlier class-body
# names, so FULL_RULES is "You review pull requests. Never approve your own code." adv_review is
# never called, so "diff" stays a placeholder. adv_classify is called once, through self, with a
# literal, so that call is its own call site and adv_classify's own call site is dropped.
from anthropic import Anthropic

client = Anthropic()


class AdvReviewPrompts:
    SYSTEM = "You review pull requests."
    RULES = ("Be specific.", "Be kind.")
    FULL_RULES = SYSTEM + " Never approve your own code."

    @staticmethod
    def adv_user_turn(diff):
        return "Review this diff:\n" + diff

    @classmethod
    def adv_system_text(cls):
        return cls.SYSTEM + " " + " ".join(cls.RULES)


def adv_review(diff):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=800,
        system=AdvReviewPrompts.adv_system_text(),
        messages=[
            {"role": "user", "content": AdvReviewPrompts.adv_user_turn(diff)},
            {"role": "user", "content": AdvReviewPrompts.FULL_RULES},
        ],
    )


class AdvTriageBot:
    LABELS = "bug, feature, question"

    def __init__(self):
        self.client = Anthropic()

    def adv_classify(self, text):
        return self.client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=20,
            system="Label the ticket as one of: " + self.LABELS + ".",
            messages=[{"role": "user", "content": text}],
        )

    def adv_triage_login(self):
        return self.adv_classify("I cannot log in.")
