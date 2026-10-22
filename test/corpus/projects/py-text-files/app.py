# Project: py-text-files (app.py)
# Tests: prompt text read from files the code loads: open("prompts/system.txt").read() (this file is
# at the project root, so the path is the same from the root and from this folder) and
# (Path(__file__).parent / "prompts" / "closing.md").read_text(); plus a shared constant.
# Expected: SPEC 5: each read of an existing project file is one text segment holding the whole
# file (both files end with a newline, which is part of the value). BRAND_VOICE is imported.
from pathlib import Path

from anthropic import Anthropic

from constants import BRAND_VOICE

SYSTEM = open("prompts/system.txt").read()
CLOSING = (Path(__file__).parent / "prompts" / "closing.md").read_text()

client = Anthropic()


def answer_question(q):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=500,
        system=SYSTEM + BRAND_VOICE,
        messages=[{"role": "user", "content": q}],
    )


def follow_up(q):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=500,
        system=BRAND_VOICE,
        messages=[{"role": "user", "content": q + "\n" + CLOSING}],
    )
