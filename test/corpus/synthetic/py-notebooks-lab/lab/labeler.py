"""Labels reviews in bulk, with the prompt the notebook settled on. Run: python -m lab.labeler data/reviews.csv"""

import csv
import sys
from pathlib import Path

from anthropic import Anthropic

LABEL_SYSTEM = (Path(__file__).parent / "prompts" / "label.md").read_text(encoding="utf-8")

client = Anthropic()


def label(review_text: str) -> str:
    reply = client.messages.create(
        model="claude-opus-5-5",
        max_tokens=5,
        system=LABEL_SYSTEM,
        messages=[{"role": "user", "content": f"<review>\n{review_text}\n</review>"}],
    )
    return reply.content[0].text.strip().lower()


def main(path: str) -> None:
    with open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            print(row["id"], label(row["text"]))


if __name__ == "__main__":
    main(sys.argv[1])
