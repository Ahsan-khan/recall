# Project: py_module_shadowing (app.py)
# Tests: import resolution when a module file and a folder share a name.
# Expected (importlib's FileFinder): in one folder a regular package (prompts/__init__.py) wins over
# a module file (prompts.py), and a module file (texts.py) wins over a folder without __init__.py.
from anthropic import Anthropic

from prompts import SYSTEM
from texts import FOOTER

client = Anthropic()


def adv_shadow_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=SYSTEM,
        messages=[{"role": "user", "content": question + " " + FOOTER}],
    )
