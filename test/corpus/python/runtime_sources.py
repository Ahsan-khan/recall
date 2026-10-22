# Case: runtime_sources
# Tests: values the scanner cannot read: os.environ.get(...), a function imported from a
# package outside the project, and a project function that builds text in a loop.
# Expected: SPEC 5: environment values, unknown calls and loop-built text are dynamic, with the
# call's source text as expr. build_rules has a loop, so it is not a "simple helper". The "\n"
# literal between them stays text, and "question" is a placeholder: partial.
import os

from openai import OpenAI
from prompt_vault_client import fetch_prompt_from_db

client = OpenAI()

RULES = ["Be kind.", "Be brief."]


def build_rules():
    text = ""
    for rule in RULES:
        text += rule + "\n"
    return text


def support_reply(question):
    return client.responses.create(
        model="gpt-5",
        instructions=os.environ.get("SUPPORT_PROMPT", "You are support.") + "\n" + fetch_prompt_from_db("footer"),
        input=build_rules() + question,
    )
