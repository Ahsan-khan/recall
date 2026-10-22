# Project: py_text_file_traps (app.py)
# Tests: text files read the way Windows-made files often are: a CR LF file read with read_text(),
# a UTF-8 BOM file opened with encoding="utf-8" and with "utf-8-sig", a CR LF file opened with
# newline="", and a file read as bytes and decoded.
# Expected: text mode turns CR LF into LF; the "utf-8" codec keeps the BOM as U+FEFF at the start
# of the value (shown as a marked piece named BOM, since it is invisible and SPEC 7 keeps a file's
# BOM out of its editable text), "utf-8-sig" drops it; newline="" turns off newline translation,
# so CR LF stays; read_bytes().decode() never translates newlines and is not a read SPEC 5 lists,
# so it is dynamic.
from pathlib import Path

from anthropic import Anthropic

HERE = Path(__file__).parent

CRLF_TEXT = (HERE / "prompts" / "crlf.txt").read_text(encoding="utf-8")
BOM_TEXT = open(HERE / "prompts" / "bom.txt", encoding="utf-8").read()
SIG_TEXT = open(HERE / "prompts" / "bom_sig.txt", encoding="utf-8-sig").read()
KEEP_CRLF = open(HERE / "prompts" / "keep_crlf.txt", encoding="utf-8", newline="").read()
BYTES_TEXT = (HERE / "prompts" / "crlf.txt").read_bytes().decode("utf-8")

client = Anthropic()


def adv_file_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=300,
        system=CRLF_TEXT + SIG_TEXT,
        messages=[
            {"role": "user", "content": BOM_TEXT + question},
            {"role": "user", "content": KEEP_CRLF},
            {"role": "user", "content": BYTES_TEXT},
        ],
    )
