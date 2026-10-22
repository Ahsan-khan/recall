# Project: py-src-layout (src/acme_bot/bot.py)
# Tests: an absolute import of the project's own package in a src/ layout
# ("from acme_bot.prompts import ..."), which must be resolved against src/ (SPEC 5), through a
# package __init__ re-export, plus a helper call that depends on the wrapper's parameter.
# Expected: ask_about_order's only caller (scripts/demo.py) passes a literal, so the call site is
# reported there and not here.
from openai import OpenAI

from acme_bot.prompts import SYSTEM_PROMPT, build_question

client = OpenAI()


def ask_about_order(order_id):
    return client.responses.create(
        model="gpt-5",
        instructions=SYSTEM_PROMPT,
        input=build_question(order_id),
    )
