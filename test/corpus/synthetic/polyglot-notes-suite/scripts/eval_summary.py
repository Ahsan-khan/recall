"""Scores the gateway's summary prompt against saved notes. Run: python scripts/eval_summary.py notes/"""

import sys
from pathlib import Path

from anthropic import Anthropic

JUDGE_SYSTEM = (
    "You grade a three-bullet summary of a note. "
    "Answer PASS if every bullet is supported by the note and no name or date was changed, otherwise FAIL."
)

client = Anthropic()


def grade(note: str, summary: str) -> str:
    reply = client.messages.create(
        model="claude-opus-5-5",
        max_tokens=10,
        system=JUDGE_SYSTEM,
        messages=[{"role": "user", "content": f"Note:\n{note}\n\nSummary:\n{summary}"}],
    )
    return reply.content[0].text


if __name__ == "__main__":
    for path in Path(sys.argv[1]).glob("*.txt"):
        note, summary = path.read_text(encoding="utf-8").split("\n---\n", 1)
        print(path.name, grade(note, summary))
