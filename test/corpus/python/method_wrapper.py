# Case: method_wrapper
# Tests: a wrapper that is a method (SupportBot.reply_to_customer) whose parameter reaches the
# prompt, called on an instance built in the same file.
# Expected: SPEC 5 (wrappers): bot.reply_to_customer("...") is a call of that method, so it is the
# call site, with the literal in place of the parameter; it is the method's only call, so the
# method's own call site is dropped. self.SYSTEM is a class attribute (SPEC 5, names).
from openai import OpenAI


class SupportBot:
    SYSTEM = "You are the Acme support bot."

    def __init__(self):
        self.client = OpenAI()

    def reply_to_customer(self, customer_message):
        return self.client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": self.SYSTEM},
                {"role": "user", "content": customer_message},
            ],
        )


bot = SupportBot()
answer = bot.reply_to_customer("My invoice is wrong.")
