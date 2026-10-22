# Project: py-imports (support/triage.py)
# Tests: relative imports ("from .prompts import TRIAGE" and "from . import prompts as
# local_prompts"), dict members with literal keys, and attribute access on an imported module.
# Expected: both relative imports reach support/prompts.py (not the top-level prompts.py), so the
# system content is "You triage tickets by urgency. Labels: low, medium, high".
from openai import OpenAI

from . import prompts as local_prompts
from .prompts import TRIAGE

client = OpenAI()


def triage_ticket(ticket):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": TRIAGE["system"] + " Labels: " + local_prompts.TRIAGE["labels"]},
            {"role": "user", "content": ticket},
        ],
    )
