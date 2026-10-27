"""Decision letter drafts (Cohere). An adjuster always edits and sends the letter."""

import os

import cohere

from claims.config import settings
from claims.prompts import LETTER_SYSTEM

co = cohere.ClientV2(api_key=os.environ["CO_API_KEY"])


def draft_decision_letter(claimant_name: str, decision: str, adjuster_notes: str) -> str:
    response = co.chat(
        model=settings.letter_model,
        messages=[
            {"role": "system", "content": LETTER_SYSTEM},
            {
                "role": "user",
                "content": f"Claimant: {claimant_name}\nDecision: {decision}\n\nThe adjuster's reasons:\n{adjuster_notes}\n\n"
                "Write the letter. Sign it \"Claims Team, Harbor Mutual\".",
            },
        ],
        temperature=0.3,
    )
    return response.message.content[0].text
