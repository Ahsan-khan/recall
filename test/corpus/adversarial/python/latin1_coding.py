# -*- coding: latin-1 -*-
# Case: latin1_coding (adversarial)
# Tests: a source file declared latin-1 (PEP 263) whose accented letters are single latin-1
# bytes (0xEA, 0xE9), which are not valid UTF-8.
# Expected: Python decodes the file as latin-1 and sends the French sentence with its accents.
# SPEC 4.2 reads sources as UTF-8, so the scanner must not guess: showing replacement characters
# would be wrong and skipping silently is not allowed, so the file gets one read-error issue
# (line 1) and no call is listed. Written by a script in latin-1.
from anthropic import Anthropic

client = Anthropic()

SYSTEM = "Vous êtes un assistant de café."


def adv_latin1(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=100,
        system=SYSTEM,
        messages=[{"role": "user", "content": "Question : " + question}],
    )
