"""The nightly sweep that asks Mistral for signals the investigations team should look at."""

import json
import logging
import os

from mistralai import Mistral

from claims import db
from claims.config import settings
from claims.prompts import FRAUD_SYSTEM

log = logging.getLogger(__name__)

mistral = Mistral(api_key=os.environ["MISTRAL_API_KEY"])


def nightly_fraud_sweep() -> int:
    """Run by the scheduler at 02:00 UTC. Returns how many claims were sent for review."""
    flagged = 0
    for claim in db.claims_filed_since(hours=24):
        response = mistral.chat.complete(
            model=settings.fraud_model,
            messages=[
                {"role": "system", "content": FRAUD_SYSTEM},
                {
                    "role": "user",
                    "content": (
                        f"Claim {claim.claim_id} for policy {claim.policy_number}, filed {claim.filed_at:%Y-%m-%d}.\n"
                        f"Incident date on the form: {claim.incident_date}\n"
                        f"Amount claimed: {claim.amount_claimed}\n\n"
                        f"Description from the claimant:\n{claim.description}"
                    ),
                },
            ],
            response_format={"type": "json_object"},
            temperature=0,
        )
        try:
            result = json.loads(response.choices[0].message.content)
        except (json.JSONDecodeError, TypeError):
            log.warning("Unreadable fraud answer for %s", claim.claim_id)
            continue
        if result.get("needs_review"):
            db.flag_for_review(claim.claim_id, result.get("signals", []))
            flagged += 1
    return flagged
