# Project: py_open_default_encoding (app.py)
# Tests: prompt files opened without encoding=: one holding non-ASCII text (UTF-8 bytes), one
# holding only ASCII.
# Expected: without encoding=, Python decodes with the locale's encoding. On this Windows PC that is
# cp1252 (Python 3.12, no UTF-8 mode), so the model receives "RÃ©ponds en franÃ§ais."; on Linux or
# macOS it receives "Réponds en français.". The text depends on the machine, so it is dynamic.
# ASCII decodes the same in every locale encoding, so the English file is exact.
from pathlib import Path

from anthropic import Anthropic

HERE = Path(__file__).parent

FRENCH = open(HERE / "prompts" / "fr.txt").read()
ENGLISH = (HERE / "prompts" / "en.txt").read_text()

client = Anthropic()


def adv_lang_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=FRENCH + ENGLISH,
        messages=[{"role": "user", "content": question}],
    )
